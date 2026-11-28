import { randomBytes } from "node:crypto";
import { z } from "zod";
import { createSessionToken, hashToken } from "./security.js";
import { androidChallenge } from "./android-auth.js";
import { sessionCookie } from "./account-sessions.js";
import { createRateLimit } from "../runtime/rate-limit.js";

const route = "/api/auth/native-device";
const lifetimeMs = 10 * 60 * 1000;
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const platform = z.enum(["ios"]);
const startSchema = z.object({ challenge: token, platform }).strict();
const exchangeSchema = z.object({ attempt: token, verifier: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/), platform }).strict();
const approveSchema = z.object({ code: z.string().trim().min(1).max(32) }).strict();
const codeAlphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

function purpose(value) {
  return `native-device:${value}`;
}

export function normalizeNativeDeviceCode(value) {
  return String(value || "").toUpperCase().replace(/[^23456789ABCDEFGHJKMNPQRSTUVWXYZ]/g, "");
}

export function formatNativeDeviceCode(value) {
  const code = normalizeNativeDeviceCode(value);
  return code.match(/.{1,4}/g)?.join("-") || "";
}

export function createNativeDeviceCode(randomBytesImpl = randomBytes) {
  const bytes = randomBytesImpl(12);
  return [...bytes].map((byte) => codeAlphabet[byte % codeAlphabet.length]).join("");
}

export function registerNativeDeviceAuthRoutes(app, {
  enabled, limit, asyncRoute, requireAuth, query, transaction, createSessionRecord, setSession,
}) {
  app.use(route, (_req, res, next) => {
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
    next();
  });
  app.get(`${route}/config`, (_req, res) => res.json({ enabled }));
  if (!enabled) return;

  // Polling once every two seconds must not spend the start/approve budget.
  const pollLimit = createRateLimit({ windowMs: 60_000, max: 90 });
  app.post(`${route}/start`, limit, asyncRoute(async (req, res) => {
    const parsed = startSchema.safeParse(req.body);
    if (!parsed.success || !req.is("application/json") || req.cookies?.[sessionCookie]) {
      return res.status(400).json({ error: "Неверный запрос подключения" });
    }
    const attempt = createSessionToken();
    const code = createNativeDeviceCode();
    const expiresAt = new Date(Date.now() + lifetimeMs);
    await query(
      `INSERT INTO yandex_oauth_attempts
       (state_hash,code_verifier,next_path,purpose,user_id,expires_at) VALUES ($1,$2,$3,$4,NULL,$5)`,
      [hashToken(attempt), parsed.data.challenge, hashToken(code), purpose(parsed.data.platform), expiresAt],
    );
    return res.status(201).json({ attempt, code: formatNativeDeviceCode(code), expiresAt });
  }));

  app.post(`${route}/approve`, limit, requireAuth, asyncRoute(async (req, res) => {
    const parsed = approveSchema.safeParse(req.body);
    const code = parsed.success ? normalizeNativeDeviceCode(parsed.data.code) : "";
    if (!parsed.success || code.length !== 12 || !req.is("application/json")) {
      return res.status(400).json({ error: "Введите код из приложения Rollapp" });
    }
    const approved = await transaction(async client => {
      const found = await client.query(
        `SELECT state_hash,purpose,expires_at FROM yandex_oauth_attempts
         WHERE next_path=$1 AND purpose=$2 AND user_id IS NULL AND expires_at>CURRENT_TIMESTAMP
         ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
        [hashToken(code), purpose("ios")],
      );
      const attempt = found.rows[0];
      if (!attempt) return null;
      await client.query(
        `UPDATE yandex_oauth_attempts SET user_id=$1 WHERE state_hash=$2 AND user_id IS NULL`,
        [req.user.id, attempt.state_hash],
      );
      return attempt;
    });
    if (!approved) return res.status(404).json({ error: "Код не найден или уже истёк" });
    return res.json({ ok: true, platform: "ios", expiresAt: approved.expires_at });
  }));

  app.post(`${route}/exchange`, pollLimit, asyncRoute(async (req, res) => {
    const parsed = exchangeSchema.safeParse(req.body);
    if (!parsed.success || !req.is("application/json") || req.cookies?.[sessionCookie]) {
      return res.status(400).json({ error: "Неверный запрос входа" });
    }
    const result = await transaction(async client => {
      const found = await client.query(
        `SELECT user_id FROM yandex_oauth_attempts
         WHERE state_hash=$1 AND code_verifier=$2 AND purpose=$3 AND expires_at>CURRENT_TIMESTAMP
         FOR UPDATE`,
        [hashToken(parsed.data.attempt), androidChallenge(parsed.data.verifier), purpose(parsed.data.platform)],
      );
      const userId = found.rows[0]?.user_id;
      if (!found.rowCount) return { kind: "invalid" };
      if (!userId) return { kind: "pending" };
      await client.query("DELETE FROM yandex_oauth_attempts WHERE state_hash=$1", [hashToken(parsed.data.attempt)]);
      return { kind: "approved", userId, session: await createSessionRecord(client, userId) };
    });
    if (result.kind === "pending") return res.status(202).json({ approved: false });
    if (result.kind !== "approved") return res.status(401).json({ error: "Код входа недействителен или истёк" });
    await setSession(req, res, result.session, result.userId);
    return res.json({ approved: true });
  }));
}
