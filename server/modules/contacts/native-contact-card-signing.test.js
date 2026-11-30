import assert from "node:assert/strict";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { SessionCrypto } from "@tonconnect/protocol";
import { beginCell } from "@ton/core";
import test from "node:test";
import { signedCardFixture } from "../../../scripts/fixtures/signed-contact-card.js";
import { verifySignedContactCard } from "../../ton-contact-signatures.js";
import { REGISTRY_FUNDING } from "./contact-card-registry.js";
import { createNativeContactCardSigning } from "./native-contact-card-signing.js";
import { createNativeContactWalletConnector } from "./native-contact-wallet-bridge.js";
import { createContactCardSigning } from "./ton-contact-cards.js";

const owner = { id: "owner", name: "Тестовый 😀", username: "synthetic-user", email: "private" };
const stranger = { ...owner, id: "stranger" };
const time = 1800000000;
const recoveryA = `0:${"aa".repeat(32)}`;
const recoveryB = `0:${"bb".repeat(32)}`;
const idle = () => new Promise(setImmediate);

function setup(t) {
  let clock = time * 1000;
  let challenge;
  const signing = createContactCardSigning({ env: { PUBLIC_APP_URL: "https://cards.example" }, now: () => clock });
  const issue = signing.issue;
  signing.issue = (...params) => { challenge = issue(...params); return challenge; };
  const connectors = [];
  const native = createNativeContactCardSigning({ signing, now: () => clock, connectorFactory: () => {
    let listener;
    const connector = {
      closed: false, sends: [],
      setConnectionNetwork(value) { assert.equal(value, "-3"); },
      onStatusChange(callback) { listener = callback; return () => { listener = null; }; },
      pauseConnection() { this.closed = true; },
      connect(source, options) {
        assert.equal(source.bridgeUrl, "https://bridge.tonapi.io/bridge");
        assert.equal(options.request.tonProof, challenge.payload);
        assert.equal(options.signal.aborted, false);
        return `${source.universalLink}?r=local-synthetic-code`;
      },
      approve(chain = "-3", seed = 1) {
        this.fixture = signedCardFixture({ now: time, domain: "cards.example", claim: challenge.claim, payload: challenge.payload, seed });
        const { wallet, proof } = this.fixture;
        this.wallet = { account: { address: wallet.address, walletStateInit: wallet.stateInit, publicKey: wallet.publicKey, chain },
          connectItems: { tonProof: { proof } } };
        listener?.(this.wallet);
      },
      async signData(body) {
        assert.equal(body.text, this.fixture.signedData.payload.text);
        if (this.refuseSignature) throw Object.assign(new Error("rejected"), { name: "UserRejectsError" });
        return this.fixture.signedData;
      },
      sendTransaction(body) {
        this.sends.push(body);
        return new Promise((resolve, reject) => { this.acceptTransaction = resolve; this.refuseTransaction = reject; });
      },
    };
    connectors.push(connector);
    return connector;
  } });
  let session;
  const start = async (previous) => {
    session = await native.start(owner, { wallet: "tonkeeper", previous });
    return { id: session.id, connector: connectors.at(-1), initial: session };
  };
  t.after(() => {
    if (session) { try { native.cancel(owner, { id: session.id }); } catch { /* The test already retired it. */ } }
  });
  return { native, start, advance: (ms) => { clock += ms; } };
}

test("native QR session is account-bound, supports signature retry and exports the verified portable file", async (t) => {
  const { native, start } = setup(t);
  await assert.rejects(() => native.start(owner, { wallet: "https://untrusted.example" }), /поддерживаемый/);
  const { id, connector, initial } = await start();
  assert.equal(initial.phase, "pairing");
  assert.match(initial.qr, /^https:\/\/app\.tonkeeper\.com\//);
  assert.throws(() => native.status(stranger, { id }), { status: 409 });
  assert.throws(() => native.sign(owner, { id }), { status: 409 });
  connector.approve();
  const approved = native.status(owner, { id });
  assert.equal(approved.phase, "ready");
  assert.equal(approved.qr, undefined);
  assert.equal(approved.address, connector.fixture.wallet.address);
  connector.refuseSignature = true;
  assert.equal(native.sign(owner, { id }).phase, "signing");
  assert.throws(() => native.sign(owner, { id }), { status: 409 });
  await idle();
  assert.equal(native.status(owner, { id }).phase, "ready");
  connector.refuseSignature = false;
  native.sign(owner, { id });
  await idle();
  const result = native.status(owner, { id });
  assert.equal(result.phase, "signed");
  assert.equal(verifySignedContactCard(result.bundle, { now: time }).card.url, "https://cards.example/synthetic-user");
  assert.doesNotMatch(JSON.stringify(result), /private|signPayload|ticket/);
  const next = await start(result.bundle);
  next.connector.approve();
  assert.equal(native.status(owner, { id: next.id }).phase, "ready");
  assert.equal(native.sign(owner, { id: next.id }).revision, 2);
  await idle();
  const update = native.status(owner, { id: next.id }).bundle;
  assert.equal(update.claim.previousHash, verifySignedContactCard(result.bundle, { now: time }).hash);
  assert.equal(connector.closed, true);
});

test("registry confirmation pins the visible review, sends one fixed Testnet transaction and distinguishes unknown delivery", async (t) => {
  const { native, start } = setup(t);
  const { id, connector } = await start();
  connector.approve();
  native.status(owner, { id });
  native.sign(owner, { id });
  await idle();
  native.status(owner, { id });
  assert.throws(() => native.register(owner, { id, reviewId: "guessed" }), { status: 409 });
  const first = native.prepare(owner, { id, recovery: recoveryA });
  const next = native.prepare(owner, { id, recovery: recoveryB });
  assert.notEqual(first.review.id, next.review.id);
  assert.equal(next.review.recovery, recoveryB);
  assert.equal(next.review.network, "-3");
  assert.equal(next.review.amount, REGISTRY_FUNDING);
  assert.equal(next.bundle.registry.address, next.review.address);
  assert.equal(connector.sends.length, 0);
  assert.throws(() => native.register(owner, { id, reviewId: first.review.id }), { status: 409 });
  assert.throws(() => native.register(stranger, { id, reviewId: next.review.id }), { status: 409 });
  const action = { id, reviewId: next.review.id, amount: "1", network: "-239", recovery: recoveryA };
  assert.equal(native.register(owner, action).phase, "registering");
  assert.throws(() => native.register(owner, action), { status: 409 });
  assert.throws(() => native.cancel(owner, { id }), { status: 409 });
  await idle();
  assert.equal(connector.sends.length, 1);
  const [tx] = connector.sends;
  assert.equal(tx.network, "-3");
  assert.equal(tx.from, next.review.owner);
  assert.equal(tx.messages.length, 1);
  assert.equal(tx.messages[0].address, next.review.address);
  assert.equal(tx.messages[0].amount, REGISTRY_FUNDING);
  connector.refuseTransaction(new Error("connection lost"));
  await idle();
  assert.equal(native.status(owner, { id }).phase, "unknown");
  assert.throws(() => native.register(owner, action), { status: 409 });
  assert.throws(() => native.prepare(owner, { id, recovery: recoveryA }), { status: 409 });
});

test("native sessions reject Mainnet, changed profiles, expired links, and switched wallets", async (t) => {
  const { native, start, advance } = setup(t);
  let session = await start();
  session.connector.approve("-239");
  assert.equal(native.status(owner, session).phase, "failed");
  assert.equal(session.connector.closed, true);
  session = await start();
  assert.throws(() => native.status({ ...owner, name: "changed" }, session), { status: 409 });
  assert.equal(session.connector.closed, true);
  session = await start();
  advance(121_000);
  assert.throws(() => native.status(owner, session), { status: 409 });
  assert.equal(session.connector.closed, true);
  advance(-121_000);
  session = await start();
  session.connector.approve();
  assert.equal(native.status(owner, session).phase, "ready");
  session.connector.wallet.account.chain = "-239";
  assert.throws(() => native.sign(owner, session), { status: 409 });
});

test("installed TON Connect SDK pairs and exchanges encrypted signature and Testnet requests through a loopback bridge", { timeout: 15_000 }, async (t) => {
  const wallet = new SessionCrypto();
  let stream;
  let clientId;
  let fixture;
  const messages = [];
  let replyId = 0;

  function emit(event) {
    const ciphertext = wallet.encrypt(JSON.stringify(event), Buffer.from(clientId, "hex"));
    const wire = { from: wallet.sessionId, message: Buffer.from(ciphertext).toString("base64") };
    stream.write(`id: ${++replyId}\ndata: ${JSON.stringify(wire)}\n\n`);
  }

  const bridge = createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (req.method === "GET" && url.pathname === "/bridge/events") {
      stream = res;
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
      res.write(": ready\n\n");
      return;
    }
    if (req.method === "POST" && url.pathname === "/bridge/message") {
      try {
        assert.equal(url.searchParams.get("client_id"), clientId);
        assert.equal(url.searchParams.get("to"), wallet.sessionId);
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const packet = Buffer.from(Buffer.concat(chunks).toString(), "base64");
        const request = JSON.parse(wallet.decrypt(packet, Buffer.from(clientId, "hex")));
        messages.push(request);
        const result = request.method === "signData" ? fixture.signedData : beginCell().endCell().toBoc().toString("base64");
        res.writeHead(200).end();
        emit({ id: request.id, result });
      } catch (error) {
        res.writeHead(400).end(String(error));
      }
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((resolve, reject) => {
    bridge.once("error", reject);
    bridge.listen(0, "127.0.0.1", resolve);
  });
  const bridgeUrl = `http://127.0.0.1:${bridge.address().port}/bridge`;
  const signing = createContactCardSigning({ env: { PUBLIC_APP_URL: "https://cards.example" }, now: () => time * 1000 });
  let issued;
  const issue = signing.issue;
  signing.issue = (...args) => { issued = issue(...args); return issued; };
  const native = createNativeContactCardSigning({ signing, now: () => time * 1000, connectorFactory: (manifestUrl) => {
    const sdk = createNativeContactWalletConnector(manifestUrl);
    const connect = sdk.connect.bind(sdk);
    sdk.connect = (source, options) => connect({ ...source, bridgeUrl }, options);
    return sdk;
  } });
  let session;
  t.after(async () => {
    if (session) { try { native.cancel(owner, { id: session.id }); } catch { /* A test failure may leave a request pending. */ } }
    bridge.closeAllConnections();
    await new Promise((resolve) => bridge.close(resolve));
  });

  async function waitFor(read, predicate) {
    for (let attempt = 0; attempt < 60; attempt++) {
      const value = read();
      if (predicate(value)) return value;
      await delay(35);
    }
    assert.fail(`Bridge condition timed out: ${JSON.stringify(read())}`);
  }

  session = await native.start(owner, { wallet: "tonkeeper" });
  const link = new URL(session.qr);
  clientId = link.searchParams.get("id");
  const request = JSON.parse(link.searchParams.get("r"));
  assert.match(clientId, /^[a-f0-9]{64}$/);
  assert.equal(request.manifestUrl, "https://cards.example/tonconnect-manifest.json");
  assert.equal(request.items.find((item) => item.name === "ton_proof").payload, issued.payload);
  fixture = signedCardFixture({ now: time, domain: "cards.example", claim: issued.claim, payload: issued.payload });
  await waitFor(() => Boolean(stream), Boolean);
  emit({ event: "connect", id: 1, payload: { items: [
    { name: "ton_addr", address: fixture.wallet.address, network: "-3", walletStateInit: fixture.wallet.stateInit,
      publicKey: fixture.wallet.publicKey },
    { name: "ton_proof", proof: fixture.proof },
  ], device: { platform: "iphone", appName: "tonkeeper", appVersion: "1.0", maxProtocolVersion: 2,
    features: [{ name: "SignData", types: ["text"] }, { name: "SendTransaction", maxMessages: 1 }] } } });
  await waitFor(() => native.status(owner, session), (state) => state.phase === "ready");
  native.sign(owner, session);
  const signed = await waitFor(() => native.status(owner, session), (state) => state.phase === "signed");
  assert.equal(verifySignedContactCard(signed.bundle, { now: time }).revision, 1);
  const prepared = native.prepare(owner, { id: session.id, recovery: recoveryA });
  native.register(owner, { id: session.id, reviewId: prepared.review.id });
  await waitFor(() => native.status(owner, session), (state) => state.phase === "submitted");
  assert.deepEqual(messages.map(({ method }) => method), ["signData", "sendTransaction"]);
  const transaction = JSON.parse(messages[1].params[0]);
  assert.equal(transaction.network, "-3");
  assert.equal(transaction.messages[0].amount, REGISTRY_FUNDING);
});
