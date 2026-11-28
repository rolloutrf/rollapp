import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cookieParser from "cookie-parser";
import express from "express";
import helmet from "helmet";
import {
  getYandexPersonalModeConfig,
  registerYandexPersonalModeRoutes,
} from "../server/experiments/yandex-personal-mode.js";

dotenv.config({ path: ".env", quiet: true });
dotenv.config({ path: ".env.local", override: true, quiet: true });
dotenv.config({ path: ".env.oauth.local", override: true, quiet: true });
dotenv.config({ path: ".env.personal.local", override: true, quiet: true });

const config = getYandexPersonalModeConfig(process.env);
if (!config.enabled) {
  throw new Error("Yandex personal-mode experiment is disabled or incomplete. See docs/yandex-personal-mode-experiment.md.");
}

const app = express();
const port = Number(process.env.ROLLAPP_PERSONAL_MODE_PORT || 8090);
if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) throw new Error("ROLLAPP_PERSONAL_MODE_PORT is invalid");
const host = "127.0.0.1";
const assets = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../server/experiments/yandex-personal-mode-assets");

app.disable("x-powered-by");
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      connectSrc: ["'self'"],
      imgSrc: ["'self'", "https://avatars.yandex.net", "data:"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'"],
    },
  },
}));
app.use(express.json({ limit: "192kb", strict: true }));
app.use(cookieParser());

const experiment = registerYandexPersonalModeRoutes(app);

app.get("/healthz", (_req, res) => res.set("Cache-Control", "no-store").json({
  ok: true,
  experiment: "yandex-personal-mode",
  database: false,
  enabled: experiment.enabled,
}));
app.get("/", (_req, res) => res.set("Cache-Control", "no-store").sendFile(path.join(assets, "index.html")));
app.get("/personal-mode.js", (_req, res) => res.set("Cache-Control", "no-cache").sendFile(path.join(assets, "personal-mode.js")));
app.get("/personal-mode.css", (_req, res) => res.set("Cache-Control", "no-cache").sendFile(path.join(assets, "personal-mode.css")));

const server = app.listen(port, host, () => {
  console.log(`Yandex personal-mode experiment: ${config.origin}`);
  console.log("Persistent database: disabled");
});

function stop() {
  server.close((error) => {
    if (error) console.error(error.message);
    process.exitCode = error ? 1 : 0;
  });
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
