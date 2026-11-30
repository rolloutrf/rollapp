import { randomUUID } from "node:crypto";
import { Worker } from "node:worker_threads";

let bridge;
const connections = new Map();

function walletWorker() {
  if (bridge) return bridge;
  // TON Connect 4 logs decrypted RPC and proof bodies through the console.
  // Keep its stdout and stderr in the worker, away from application logs.
  const worker = new Worker(new URL("./native-contact-wallet-worker.js", import.meta.url), { stdout: true, stderr: true });
  worker.stdout.resume();
  worker.stderr.resume();
  worker.on("message", (event) => connections.get(event.connection)?.receive(event));
  const stopped = () => {
    if (bridge !== worker) return;
    bridge = null;
    for (const peer of [...connections.values()]) peer.fail();
  };
  worker.on("error", stopped);
  worker.on("exit", stopped);
  worker.unref();
  bridge = worker;
  return worker;
}

export function createNativeContactWalletConnector(manifestUrl) {
  const worker = walletWorker();
  const connection = randomUUID();
  const pending = new Map();
  let next = 0;
  let network;
  let wallet;
  let listener;
  let onError;
  let closed = false;

  function fail() {
    if (closed) return;
    closed = true;
    wallet = null;
    connections.delete(connection);
    for (const request of pending.values()) request.reject(new Error("Подключение к кошельку прервано"));
    pending.clear();
    onError?.();
    if (!connections.size && bridge === worker) {
      bridge = null;
      worker.terminate().catch(() => {});
    }
  }

  connections.set(connection, { fail, receive(event) {
    if (event.kind === "wallet") {
      wallet = event.wallet;
      listener?.(wallet);
    } else if (event.kind === "status-error") {
      onError?.();
    } else {
      const request = pending.get(event.id);
      if (!request) return;
      if (event.kind === "result") request.resolve(event.result);
      else request.reject(Object.assign(new Error("Кошелёк отклонил запрос или связь прервалась"), { name: event.errorName }));
    }
  } });

  function send(action, args, signal) {
    if (closed || signal?.aborted) return Promise.reject(new Error("Подключение к кошельку прервано"));
    const id = ++next;
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        pending.delete(id);
        signal?.removeEventListener("abort", cancel);
      };
      const cancel = () => {
        cleanup();
        worker.postMessage({ kind: "abort", connection, id, action });
        reject(new Error("Запрос к кошельку отменён"));
      };
      pending.set(id, { resolve(result) { cleanup(); resolve(result); }, reject(error) { cleanup(); reject(error); } });
      signal?.addEventListener("abort", cancel, { once: true });
      worker.postMessage({ kind: "command", connection, id, action, args });
    });
  }

  return {
    get wallet() { return wallet; },
    setConnectionNetwork(value) { network = value; },
    onStatusChange(callback, errors) {
      listener = callback;
      onError = errors;
      return () => { listener = null; onError = null; };
    },
    connect(source, { request, openingDeadlineMS, signal }) {
      return send("connect", { source, manifestUrl, network, request, openingDeadlineMS }, signal);
    },
    signData(body, { signal }) { return send("signData", body, signal); },
    sendTransaction(body, { signal }) { return send("sendTransaction", body, signal); },
    pauseConnection() {
      if (closed) return;
      worker.postMessage({ kind: "close", connection });
      fail();
    },
  };
}
