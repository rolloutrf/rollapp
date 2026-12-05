import "dotenv/config";
import dotenv from "dotenv";
import { spawn, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(import.meta.url);
const scriptDirectory = path.dirname(scriptPath);
const projectDirectory = path.resolve(scriptDirectory, "..");
const pidFilePath = path.join(projectDirectory, ".rollapp-db-tunnel.pid");
const logFilePath = path.join(projectDirectory, ".rollapp-db-tunnel.log");
dotenv.config({ path: path.join(projectDirectory, ".env.local"), override: false, quiet: true });

const wait = (duration) => new Promise((resolve) => setTimeout(resolve, duration));

function requiredValue(environment, name) {
  const value = String(environment[name] || "").trim();
  if (!value) throw new Error(`Укажите ${name} в .env.`);
  return value;
}

function portValue(value, name, fallback) {
  const candidate = value === undefined || value === "" ? fallback : Number(value);
  if (!Number.isSafeInteger(candidate) || candidate < 1 || candidate > 65_535) {
    throw new Error(`${name} должен быть портом от 1 до 65535.`);
  }
  return candidate;
}

function databaseTarget(environment) {
  const connectionString = String(environment.DATABASE_URL || "").trim();
  if (connectionString) {
    let connectionUrl;
    try {
      connectionUrl = new URL(connectionString);
    } catch {
      throw new Error("DATABASE_URL должен быть корректным PostgreSQL URL.");
    }
    if (connectionUrl.protocol !== "postgres:" && connectionUrl.protocol !== "postgresql:") {
      throw new Error("DATABASE_URL должен использовать протокол postgres или postgresql.");
    }
    return {
      connectionString,
      host: connectionUrl.hostname,
      port: portValue(connectionUrl.port, "Порт PostgreSQL", 5432),
    };
  }

  return {
    connectionString: "",
    host: requiredValue(environment, "PGHOST"),
    port: portValue(environment.PGPORT, "PGPORT", 5432),
  };
}

export function readTunnelConfig(environment = process.env) {
  const database = databaseTarget(environment);
  return {
    database,
    localPort: portValue(environment.ROLLAPP_TUNNEL_LOCAL_PORT, "ROLLAPP_TUNNEL_LOCAL_PORT", 15432),
    sshHost: requiredValue(environment, "ROLLAPP_TUNNEL_SSH_HOST"),
    sshKeyPath: String(environment.ROLLAPP_TUNNEL_SSH_KEY || "").trim(),
    sshUser: requiredValue(environment, "ROLLAPP_TUNNEL_SSH_USER"),
  };
}

export function createProductionDatabaseEnvironment(environment, config = readTunnelConfig(environment)) {
  // Node TLS rejects an IP literal as SNI servername; for on-VM targets the
  // certificate's IP SAN is checked without an explicit servername instead.
  const tlsServername = net.isIP(config.database.host) ? "" : config.database.host;
  const updated = {
    ...environment,
    DEMO_MODE: "false",
    PGHOST: "127.0.0.1",
    PGPORT: String(config.localPort),
    PGSSL_SERVERNAME: tlsServername,
  };

  if (config.database.connectionString) {
    const connectionUrl = new URL(config.database.connectionString);
    connectionUrl.hostname = "127.0.0.1";
    connectionUrl.port = String(config.localPort);
    updated.DATABASE_URL = connectionUrl.toString();
  }

  const autoConnectionString = String(environment.AUTO_DATABASE_URL || "").trim();
  if (autoConnectionString) {
    const autoConnectionUrl = new URL(autoConnectionString);
    if (autoConnectionUrl.hostname === config.database.host) {
      updated.AUTO_PGSSL_SERVERNAME = net.isIP(autoConnectionUrl.hostname) ? "" : autoConnectionUrl.hostname;
      autoConnectionUrl.hostname = "127.0.0.1";
      autoConnectionUrl.port = String(config.localPort);
      updated.AUTO_DATABASE_URL = autoConnectionUrl.toString();
    }
  } else if (environment.AUTO_PGUSER || environment.AUTO_PGPASSWORD) {
    const autoHost = String(environment.AUTO_PGHOST || config.database.host).trim();
    if (autoHost === config.database.host) {
      updated.AUTO_PGHOST = "127.0.0.1";
      updated.AUTO_PGPORT = String(config.localPort);
      updated.AUTO_PGSSL_SERVERNAME = net.isIP(autoHost) ? "" : autoHost;
    }
  }

  return updated;
}

export function buildSshArguments(config) {
  const identityArguments = config.sshKeyPath ? ["-i", config.sshKeyPath] : [];
  return [
    "-N",
    ...identityArguments,
    "-o", "IPQoS=none",
    "-o", "BatchMode=yes",
    "-o", "ExitOnForwardFailure=yes",
    "-o", "ConnectTimeout=12",
    "-o", "ServerAliveInterval=15",
    "-o", "ServerAliveCountMax=3",
    "-o", "StrictHostKeyChecking=accept-new",
    "-L", `127.0.0.1:${config.localPort}:${config.database.host}:${config.database.port}`,
    "-l", config.sshUser,
    config.sshHost,
  ];
}

function readPidRecord() {
  try {
    const value = JSON.parse(fs.readFileSync(pidFilePath, "utf8"));
    const valid = value?.version === 1
      && Number.isSafeInteger(value.pid)
      && value.pid > 1
      && typeof value.token === "string"
      && /^[a-f0-9]{32}$/.test(value.token)
      && value.cwd === projectDirectory
      && value.script === scriptPath;
    return valid ? { kind: "valid", value } : { kind: "invalid" };
  } catch (error) {
    return error.code === "ENOENT" ? { kind: "missing" } : { kind: "invalid" };
  }
}

function removePidFile() {
  try {
    fs.unlinkSync(pidFilePath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

export function tunnelProcessMatches(record, inspect = execFileSync) {
  try {
    const command = inspect(
      "ps",
      ["-ww", "-p", String(record.pid), "-o", "command="],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
    return command.includes(scriptPath) && command.includes("supervise") && command.includes(record.token);
  } catch {
    // A sandbox can deny ps even though the controller is alive. Never unlink
    // its PID file or start a competing controller when ownership is unknown.
    throw new Error(`Не удалось проверить процесс ${record.pid}. Повторите команду вне sandbox; PID-файл сохранён.`);
  }
}

async function isTunnelListening(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: "127.0.0.1", port });
    const complete = (value) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(value);
    };
    socket.once("connect", () => complete(true));
    socket.once("error", () => complete(false));
    socket.setTimeout(750, () => complete(false));
  });
}

async function waitForTunnel(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isPostgresReachable(port)) return true;
    await wait(250);
  }
  return false;
}

async function isPostgresReachable(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: "127.0.0.1", port });
    const complete = (ready) => { socket.destroy(); resolve(ready); };
    socket.once("connect", () => {
      // PostgreSQL SSLRequest: checks the forwarded endpoint without credentials
      // or data changes. The application still verifies TLS and authenticates.
      const request = Buffer.alloc(8);
      request.writeInt32BE(8, 0);
      request.writeInt32BE(80877103, 4);
      socket.write(request);
    });
    socket.once("data", (data) => complete(data[0] === 0x53));
    socket.once("error", () => complete(false));
    socket.once("end", () => complete(false));
    socket.setTimeout(3_000, () => complete(false));
  });
}

function writeLog(message) {
  process.stdout.write(`[${new Date().toISOString()}] ${message}\n`);
}

function waitForChildExit(child) {
  return new Promise((resolve) => {
    let resolved = false;
    const complete = (result) => {
      if (resolved) return;
      resolved = true;
      resolve(result);
    };
    child.once("exit", (code, signal) => complete({ code, signal }));
    child.once("error", (error) => complete({ code: null, signal: null, error }));
  });
}

async function supervise(token) {
  const config = readTunnelConfig();
  let stopping = false;
  let sshChild;
  let retryTimer;
  let retryResolver;

  const stop = () => {
    stopping = true;
    if (sshChild && !sshChild.killed) sshChild.kill("SIGTERM");
    if (retryTimer) clearTimeout(retryTimer);
    retryResolver?.();
  };

  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);

  try {
    let attempt = 0;
    while (!stopping) {
      writeLog(`Подключение SSH-туннеля к ${config.database.host}:${config.database.port}.`);
      sshChild = spawn("ssh", buildSshArguments(config), { stdio: "inherit" });
      const startedAt = Date.now();
      let probing = false;
      let failures = 0;
      const monitoredChild = sshChild;
      const healthTimer = setInterval(async () => {
        if (probing || stopping) return;
        probing = true;
        try {
          failures = await isPostgresReachable(config.localPort) ? 0 : failures + 1;
          if (failures >= 3 && sshChild === monitoredChild) {
            writeLog("PostgreSQL не отвечает через туннель; переподключение.");
            monitoredChild.kill("SIGTERM");
          }
        } finally { probing = false; }
      }, 20_000);
      let result;
      try { result = await waitForChildExit(sshChild); }
      finally { clearInterval(healthTimer); }
      sshChild = undefined;
      if (stopping) break;

      if (Date.now() - startedAt >= 60_000) attempt = 0;
      attempt += 1;
      const delay = Math.min(30_000, 1_000 * 2 ** Math.min(attempt, 5));
      writeLog(`SSH-туннель остановлен (${result.error?.message || result.signal || result.code || "unknown"}); повтор через ${Math.round(delay / 1_000)} с.`);
      await new Promise((resolve) => {
        retryResolver = resolve;
        retryTimer = setTimeout(resolve, delay);
      });
      retryTimer = undefined;
      retryResolver = undefined;
    }
  } finally {
    const current = readPidRecord();
    if (current.kind === "valid" && current.value.pid === process.pid && current.value.token === token) {
      removePidFile();
    }
  }
}

export async function tunnelStatus() {
  const current = readPidRecord();
  if (current.kind !== "valid") {
    return { running: false, ready: false, detail: current.kind === "missing" ? "контроллер не запущен" : "PID-файл повреждён" };
  }
  if (!isProcessAlive(current.value.pid) || !tunnelProcessMatches(current.value)) {
    removePidFile();
    return { running: false, ready: false, detail: "stale PID-файл удалён" };
  }
  const config = readTunnelConfig();
  const ready = await isPostgresReachable(config.localPort);
  return { running: true, ready, detail: ready ? `127.0.0.1:${config.localPort}` : "переподключение" };
}

export async function startTunnel() {
  const config = readTunnelConfig();
  const current = readPidRecord();
  if (current.kind === "valid" && isProcessAlive(current.value.pid) && tunnelProcessMatches(current.value)) {
    const ready = await waitForTunnel(config.localPort, 20_000);
    return { started: false, ready, config };
  }
  if (current.kind === "invalid") throw new Error("PID-файл туннеля повреждён; проверьте контроллер перед повторным запуском.");
  if (current.kind === "valid") removePidFile();
  if (await isTunnelListening(config.localPort)) {
    throw new Error(`Порт 127.0.0.1:${config.localPort} уже занят другим процессом. Остановите старый туннель перед запуском контроллера.`);
  }

  const token = randomBytes(16).toString("hex");
  // Reserve before spawning so concurrent starts cannot launch two controllers.
  const pidDescriptor = fs.openSync(pidFilePath, "wx", 0o600);
  let logDescriptor;
  let child;
  try {
    logDescriptor = fs.openSync(logFilePath, "a", 0o600);
    child = spawn(process.execPath, [scriptPath, "supervise", token], {
      argv0: `rollapp-db-tunnel:${token}`,
      cwd: projectDirectory,
      detached: true,
      env: process.env,
      stdio: ["ignore", logDescriptor, logDescriptor],
    });
    if (!child.pid) throw new Error("Не удалось запустить контроллер SSH-туннеля.");
    const record = {
      version: 1,
      pid: child.pid,
      token,
      startedAt: new Date().toISOString(),
      cwd: projectDirectory,
      script: scriptPath,
    };
    fs.writeFileSync(pidDescriptor, `${JSON.stringify(record, null, 2)}\n`);
    child.unref();
  } catch (error) {
    if (child?.pid) child.kill("SIGTERM");
    removePidFile();
    throw error;
  } finally {
    fs.closeSync(pidDescriptor);
    if (logDescriptor !== undefined) fs.closeSync(logDescriptor);
  }

  const ready = await waitForTunnel(config.localPort, 20_000);
  return { started: true, ready, config };
}

export async function stopTunnel() {
  const current = readPidRecord();
  if (current.kind === "missing") return { stopped: false, detail: "контроллер уже остановлен" };
  if (current.kind === "invalid") throw new Error("PID-файл туннеля повреждён; автоматическая остановка небезопасна.");
  if (!isProcessAlive(current.value.pid) || !tunnelProcessMatches(current.value)) {
    removePidFile();
    return { stopped: false, detail: "stale PID-файл удалён" };
  }
  process.kill(current.value.pid, "SIGTERM");
  const deadline = Date.now() + 10_000;
  while (isProcessAlive(current.value.pid) && Date.now() < deadline) await wait(100);
  if (isProcessAlive(current.value.pid)) throw new Error("Контроллер SSH-туннеля не завершился за 10 секунд.");
  removePidFile();
  return { stopped: true, detail: "контроллер остановлен" };
}

async function main() {
  const command = process.argv[2];
  if (command === "supervise") {
    await supervise(process.argv[3]);
    return;
  }
  if (command === "start") {
    const result = await startTunnel();
    console.log(result.ready
      ? `SSH-туннель готов: 127.0.0.1:${result.config.localPort}.`
      : "Контроллер туннеля запущен, но подключение пока не готово. Проверьте npm run db:tunnel:status.");
    if (!result.ready) process.exitCode = 1;
    return;
  }
  if (command === "status") {
    const result = await tunnelStatus();
    console.log(`SSH-туннель: ${result.ready ? "готов" : result.running ? "переподключается" : "остановлен"} (${result.detail}).`);
    if (!result.ready) process.exitCode = 1;
    return;
  }
  if (command === "stop") {
    const result = await stopTunnel();
    console.log(`SSH-туннель: ${result.detail}.`);
    return;
  }
  console.error("Использование: node scripts/production-db-tunnel.mjs <start|status|stop>");
  process.exitCode = 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === scriptPath) {
  main().catch((error) => {
    console.error(`Ошибка SSH-туннеля: ${error?.message || error}`);
    process.exitCode = 1;
  });
}
