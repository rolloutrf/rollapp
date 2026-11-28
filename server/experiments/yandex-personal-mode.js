import { z } from "zod";
import {
  createYandexAuthorization,
  fetchYandexProfile,
  getYandexAuthConfig,
  readYandexAuthorization,
  YandexAuthError,
} from "../modules/identification/yandex-auth.js";
import {
  decryptUserCredential,
  encryptUserCredential,
  userCredentialsConfigured,
} from "../modules/auth/user-credentials.js";
import { createYandexDiskClient, DiskNotesError } from "../modules/runtime/yandex-disk.js";
import {
  createYandexPersonalStore,
  personalDocumentSchema,
  PersonalStoreError,
  personalStoreHttpError,
} from "./yandex-personal-store.js";

const ATTEMPT_COOKIE = "rw_personal_oauth";
const SESSION_COOKIE = "rw_personal_session";
const CALLBACK_PATH = "/auth/yandex/callback";
const COOKIE_LIMIT = 3_800;
const SESSION_VERSION = 1;
const SESSION_RENEWAL_WINDOW_MS = 60_000;
const hashSchema = z.string().regex(/^[0-9a-f]{64}$/);
const tokenSchema = z.string().min(1).max(8_192).regex(/^[\x21-\x7e]+$/);

const attemptSchema = z.object({
  version: z.literal(SESSION_VERSION),
  state: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  verifier: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/),
  expiresAt: z.number().safe().positive(),
}).strict();

const sessionSchema = z.object({
  version: z.literal(SESSION_VERSION),
  user: z.object({
    id: z.string().min(1).max(128).regex(/^[A-Za-z0-9._-]+$/),
    email: z.string().email().max(160),
    name: z.string().min(1).max(80),
    avatarUrl: z.string().max(2_048),
  }).strict(),
  tokens: z.object({
    accessToken: tokenSchema,
    refreshToken: tokenSchema,
    expiresAt: z.number().safe().positive(),
  }).strict(),
}).strict();

const saveSchema = z.object({
  expectedHead: hashSchema.nullable(),
  document: personalDocumentSchema,
}).strict();

const resolveSchema = z.object({
  expectedHeads: z.array(hashSchema).min(2).max(16),
  document: personalDocumentSchema,
}).strict();

export class PersonalModeError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = "PersonalModeError";
    this.code = code;
    this.status = status;
  }
}

function normalizedOrigin(value, allowHttp) {
  try {
    const url = new URL(String(value || "").trim());
    if (url.username || url.password || url.hash || url.search || url.pathname !== "/") return "";
    if (url.protocol !== "https:" && !(allowHttp && url.protocol === "http:")) return "";
    return url.origin;
  } catch {
    return "";
  }
}

export function getYandexPersonalModeConfig(env = process.env) {
  const origin = normalizedOrigin(env.ROLLAPP_PERSONAL_MODE_ORIGIN, env.NODE_ENV !== "production");
  const base = getYandexAuthConfig({
    NODE_ENV: env.NODE_ENV,
    YANDEX_OAUTH_CLIENT_ID: env.YANDEX_OAUTH_CLIENT_ID,
    YANDEX_OAUTH_CLIENT_SECRET: env.YANDEX_OAUTH_CLIENT_SECRET,
    YANDEX_OAUTH_REDIRECT_URI: env.ROLLAPP_PERSONAL_MODE_YANDEX_REDIRECT_URI,
    YANDEX_OAUTH_TEST_AUTHORIZE_URL: env.ROLLAPP_PERSONAL_MODE_TEST_AUTHORIZE_URL,
    YANDEX_OAUTH_TEST_TOKEN_URL: env.ROLLAPP_PERSONAL_MODE_TEST_TOKEN_URL,
    YANDEX_OAUTH_TEST_USER_INFO_URL: env.ROLLAPP_PERSONAL_MODE_TEST_USER_INFO_URL,
  });
  let redirect;
  try { redirect = new URL(base.redirectUri); } catch { redirect = null; }
  const enabled = env.ROLLAPP_PERSONAL_MODE_EXPERIMENT === "true" && Boolean(origin) && base.enabled &&
    userCredentialsConfigured(env) && redirect?.origin === origin && redirect.pathname === CALLBACK_PATH &&
    !redirect.search && !redirect.hash;
  return {
    ...base,
    enabled,
    origin,
    scope: "login:info login:email cloud_api:disk.app_folder",
    optionalScope: "login:avatar",
    forceConfirm: true,
  };
}

function credentialContext(kind, env) {
  return { userId: "yandex-personal-mode", provider: `personal-mode:${kind}`, env };
}

function seal(value, kind, env) {
  const envelope = encryptUserCredential(JSON.stringify(value), credentialContext(kind, env));
  if (envelope.length > COOKIE_LIMIT) {
    throw new PersonalModeError("PERSONAL_SESSION_TOO_LARGE", "Яндекс вернул слишком большой токен для stateless-сессии.", 503);
  }
  return envelope;
}

function unseal(value, kind, schema, env) {
  try { return schema.parse(JSON.parse(decryptUserCredential(value, credentialContext(kind, env)))); }
  catch { throw new PersonalModeError("PERSONAL_SESSION_INVALID", "Сессия эксперимента недействительна.", 401); }
}

export function createPersonalModeSessionCodec(env = process.env, now = () => Date.now()) {
  return {
    sealAttempt(value) { return seal(attemptSchema.parse(value), "oauth-attempt", env); },
    readAttempt(value) {
      const attempt = unseal(value, "oauth-attempt", attemptSchema, env);
      if (attempt.expiresAt <= now()) throw new PersonalModeError("PERSONAL_OAUTH_EXPIRED", "Вход через Яндекс истёк.", 401);
      return attempt;
    },
    sealSession(value) { return seal(sessionSchema.parse(value), "session", env); },
    readSession(value) {
      const session = unseal(value, "session", sessionSchema, env);
      if (session.tokens.expiresAt <= now()) throw new PersonalModeError("PERSONAL_SESSION_EXPIRED", "Сессия эксперимента истекла.", 401);
      return session;
    },
  };
}

function publicUser(profile) {
  return { id: profile.id, email: profile.email, name: profile.name, avatarUrl: profile.avatarUrl || "" };
}

function defaultDocument(profile) {
  return {
    profile: { name: profile.name, email: profile.email, bio: "", avatarUrl: profile.avatarUrl || "" },
    notes: { markdown: "" },
  };
}

function jsonError(error) {
  if (error instanceof PersonalStoreError || error instanceof DiskNotesError) return personalStoreHttpError(error);
  if (error instanceof PersonalModeError || error instanceof YandexAuthError) {
    return { status: error.status || 400, body: { error: error.message, code: error.code } };
  }
  if (error instanceof z.ZodError) {
    return { status: 400, body: { error: "Некорректный запрос.", code: "PERSONAL_REQUEST_VALIDATION" } };
  }
  throw error;
}

export function registerYandexPersonalModeRoutes(app, {
  environment = process.env,
  diskFactory = (config) => createYandexDiskClient(config),
  fetchProfile = fetchYandexProfile,
  now = () => Date.now(),
} = {}) {
  const config = getYandexPersonalModeConfig(environment);
  const codec = createPersonalModeSessionCodec(environment, now);
  const secure = config.origin.startsWith("https:");
  const commonCookie = { httpOnly: true, sameSite: "lax", secure };
  const sessionCookie = { ...commonCookie, path: "/" };
  const attemptCookie = { ...commonCookie, path: CALLBACK_PATH };

  function requireEnabled() {
    if (!config.enabled) {
      throw new PersonalModeError("PERSONAL_MODE_DISABLED", "Эксперимент personal-mode не настроен.", 503);
    }
  }

  function route(handler) {
    return async (req, res) => {
      res.set("Cache-Control", "private, no-store");
      try { await handler(req, res); }
      catch (error) {
        try {
          const response = jsonError(error);
          res.status(response.status).json(response.body);
        } catch (unexpected) {
          console.error("[yandex-personal-mode] Internal error", unexpected?.code || unexpected?.name || "unknown");
          res.status(503).json({ error: "Эксперимент временно недоступен.", code: "PERSONAL_MODE_UNAVAILABLE" });
        }
      }
    };
  }

  function requireSameOrigin(req) {
    if (req.get("origin") !== config.origin) {
      throw new PersonalModeError("PERSONAL_ORIGIN_REQUIRED", "Недоверенный источник запроса.", 403);
    }
  }

  function setSession(res, session) {
    res.cookie(SESSION_COOKIE, codec.sealSession(session), {
      ...sessionCookie,
      expires: new Date(session.tokens.expiresAt),
    });
  }

  async function authenticated(req, res) {
    requireEnabled();
    let session = codec.readSession(req.cookies?.[SESSION_COOKIE]);
    const disk = diskFactory(config);
    if (session.tokens.expiresAt <= now() + SESSION_RENEWAL_WINDOW_MS) {
      session = { ...session, tokens: await disk.refresh(session.tokens.refreshToken) };
      setSession(res, session);
    }
    return { session, disk, token: session.tokens.accessToken };
  }

  function store(connection) {
    return createYandexPersonalStore({
      disk: connection.disk,
      token: connection.token,
      ownerId: connection.session.user.id,
    });
  }

  app.get("/auth/yandex/start", route(async (_req, res) => {
    requireEnabled();
    const authorization = createYandexAuthorization(config);
    res.cookie(ATTEMPT_COOKIE, codec.sealAttempt({
      version: SESSION_VERSION,
      state: authorization.state,
      verifier: authorization.attempt.verifier,
      expiresAt: authorization.expiresAt.getTime(),
    }), { ...attemptCookie, expires: authorization.expiresAt });
    res.redirect(302, authorization.authorizationUrl);
  }));

  app.get(CALLBACK_PATH, route(async (req, res) => {
    requireEnabled();
    const attempt = codec.readAttempt(req.cookies?.[ATTEMPT_COOKIE]);
    readYandexAuthorization(attempt.state, String(req.query.state || ""));
    res.clearCookie(ATTEMPT_COOKIE, attemptCookie);
    if (req.query.error) throw new PersonalModeError("PERSONAL_OAUTH_CANCELLED", "Вход через Яндекс отменён.", 401);
    const code = typeof req.query.code === "string" ? req.query.code : "";
    const disk = diskFactory(config);
    const tokens = await disk.exchange(code, attempt.verifier);
    const profile = await fetchProfile(config, tokens.accessToken);
    const connection = { session: { user: publicUser(profile), tokens }, disk, token: tokens.accessToken };
    const personalStore = store(connection);
    const current = await personalStore.load();
    if (current.empty) await personalStore.save({ expectedHead: null, document: defaultDocument(profile) });
    setSession(res, { version: SESSION_VERSION, ...connection.session });
    res.redirect(303, "/");
  }));

  app.get("/api/experiment/personal/session", route(async (req, res) => {
    const { session } = await authenticated(req, res);
    res.json({ connected: true, user: session.user, database: false });
  }));

  app.get("/api/experiment/personal", route(async (req, res) => {
    const connection = await authenticated(req, res);
    res.json(await store(connection).load());
  }));

  app.put("/api/experiment/personal", route(async (req, res) => {
    requireSameOrigin(req);
    const payload = saveSchema.parse(req.body);
    const connection = await authenticated(req, res);
    res.json(await store(connection).save(payload));
  }));

  app.post("/api/experiment/personal/resolve", route(async (req, res) => {
    requireSameOrigin(req);
    const payload = resolveSchema.parse(req.body);
    const connection = await authenticated(req, res);
    res.json(await store(connection).resolve(payload));
  }));

  app.post("/api/experiment/personal/logout", route(async (req, res) => {
    requireSameOrigin(req);
    res.clearCookie(SESSION_COOKIE, sessionCookie);
    res.json({ ok: true });
  }));

  return { enabled: config.enabled, config };
}
