import { parentPort } from "node:worker_threads";
import TonConnect from "@tonconnect/sdk";

const connections = new Map();

function close(connection) {
  const session = connections.get(connection);
  if (!session) return;
  connections.delete(connection);
  session.unsubscribe();
  session.lifetime.abort();
  session.connector.pauseConnection();
}

function connect(connection, args) {
  const values = new Map();
  const storage = {
    async getItem(key) { return values.get(key) ?? null; },
    async setItem(key, value) { values.set(key, value); },
    async removeItem(key) { values.delete(key); },
  };
  const connector = new TonConnect({ manifestUrl: args.manifestUrl, storage,
    analytics: { mode: "off" }, disableAutoPauseConnection: true });
  const unsubscribe = connector.onStatusChange((wallet) => {
    parentPort.postMessage({ kind: "wallet", connection, wallet });
  }, () => parentPort.postMessage({ kind: "status-error", connection }));
  const session = { connector, unsubscribe, lifetime: new AbortController(), commands: new Map() };
  connections.set(connection, session);
  connector.setConnectionNetwork(args.network);
  return connector.connect(args.source, { request: args.request, openingDeadlineMS: args.openingDeadlineMS,
    signal: session.lifetime.signal });
}

parentPort.on("message", async ({ kind, id, connection, action, args }) => {
  if (kind === "close") { close(connection); return; }
  const session = connections.get(connection);
  if (kind === "abort") {
    if (session?.commands.has(id)) session.commands.get(id).abort();
    else if (action === "connect") close(connection);
    return;
  }
  try {
    let result;
    if (action === "connect") {
      result = connect(connection, args);
    } else {
      const controller = new AbortController();
      session.commands.set(id, controller);
      const signal = AbortSignal.any([session.lifetime.signal, controller.signal]);
      result = await session.connector[action](args, { signal });
    }
    parentPort.postMessage({ kind: "result", connection, id, result });
  } catch (error) {
    if (action === "connect") close(connection);
    parentPort.postMessage({ kind: "failure", connection, id,
      errorName: error?.name === "UserRejectsError" ? "UserRejectsError" : "Error" });
  } finally {
    session?.commands.delete(id);
  }
});
