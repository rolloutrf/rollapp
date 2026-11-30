import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { publicContactCard } from "../../../shared/modules/contacts/contact-card.js";
import { CONTACT_CARD_NETWORK } from "../../../shared/modules/contacts/ton-contact-card.js";
import { CardSignatureError } from "../../ton-contact-signatures.js";
import { TON_CONNECT_BRIDGE_ORIGINS } from "../payments/ton-connect.js";
import { prepareRegistryDeployment } from "./contact-card-registry.js";
import { createNativeContactWalletConnector } from "./native-contact-wallet-bridge.js";

const walletNames = new Set(["tonkeeper", "mytonwallet"]);
const walletFiles = [new URL("../../../public/tonconnect-wallets.json", import.meta.url),
  new URL("../../../dist/tonconnect-wallets.json", import.meta.url)];

function walletSource(name) {
  if (!walletNames.has(name)) throw new CardSignatureError("Выберите поддерживаемый Testnet-кошелёк");
  const file = walletFiles.find(existsSync);
  const entry = file && JSON.parse(readFileSync(file, "utf8")).find((wallet) => wallet.app_name === name);
  const bridgeUrl = entry?.bridge.find((bridge) => bridge.type === "sse")?.url;
  const universalLink = entry?.universal_url;
  if (!bridgeUrl || !universalLink || !TON_CONNECT_BRIDGE_ORIGINS.includes(new URL(bridgeUrl).origin)
    || new URL(universalLink).protocol !== "https:") {
    throw new CardSignatureError("Подключение кошелька временно недоступно", 503);
  }
  return { bridgeUrl, universalLink };
}

function rejectedByWallet(error) { return error?.name === "UserRejectsError"; }

export function createNativeContactCardSigning({ signing, connectorFactory = createNativeContactWalletConnector, now = Date.now, maxSessions = 128 }) {
  const sessions = new Map();
  const byAccount = new Map();

  function closeTransport(session) {
    session.unsubscribe?.();
    session.unsubscribe = null;
    session.lifetime.abort();
    session.connector.pauseConnection();
  }

  function retire(session) {
    sessions.delete(session.id);
    if (byAccount.get(session.userId) === session.id) byAccount.delete(session.userId);
    clearTimeout(session.timer);
    closeTransport(session);
  }

  function expiresIn(session, milliseconds) {
    clearTimeout(session.timer);
    session.deadline = now() + milliseconds;
    session.timer = setTimeout(() => retire(session), milliseconds);
    session.timer.unref?.();
  }

  function ownerSession(user, id) {
    const session = sessions.get(id);
    if (!session || session.userId !== user.id) throw new CardSignatureError("Сессия подписи истекла. Подключите кошелёк заново.", 409);
    if (session.deadline <= now()) {
      retire(session);
      throw new CardSignatureError("Сессия подписи истекла. Подключите кошелёк заново.", 409);
    }
    return session;
  }

  function current(user, id) {
    const session = ownerSession(user, id);
    if (JSON.stringify(session.card) !== JSON.stringify(publicContactCard(user, session.origin))) {
      retire(session);
      throw new CardSignatureError("Профиль изменился. Создайте подпись заново.", 409);
    }
    return session;
  }

  function assertWallet(session, address) {
    const account = session.connector.wallet?.account;
    if (!account || account.chain !== CONTACT_CARD_NETWORK || account.address.toLowerCase() !== address.toLowerCase()) {
      throw new CardSignatureError("Кошелёк изменился. Подключитесь заново.", 409);
    }
  }

  function snapshot(session) {
    const prepared = session.prepared;
    return {
      id: session.id,
      phase: session.phase,
      revision: session.revision,
      expiresAt: Math.floor(session.deadline / 1000),
      ...(session.phase === "pairing" ? { qr: session.qr } : {}),
      address: session.proven?.address,
      error: session.error,
      bundle: session.bundle,
      ...(prepared ? { review: { id: prepared.id, address: prepared.address, owner: prepared.owner,
        recovery: prepared.recovery, hash: prepared.hash, codeHash: prepared.codeHash,
        validUntil: prepared.transaction.validUntil, network: prepared.transaction.network, amount: prepared.transaction.messages[0].amount } } : {}),
    };
  }

  function failed(session, message) {
    session.phase = "failed";
    session.error = message;
    closeTransport(session);
    expiresIn(session, 15 * 60_000);
  }

  return {
    async start(user, { wallet, previous }) {
      const source = walletSource(wallet);
      const existing = sessions.get(byAccount.get(user.id));
      if (existing?.phase === "registering") throw new CardSignatureError("Дождитесь ответа кошелька на запрос записи", 409);
      if (!existing && sessions.size >= maxSessions) throw new CardSignatureError("Сервис подписи занят. Попробуйте позже.", 503);
      const challenge = signing.issue(user, previous);
      if (existing) retire(existing);
      const connector = connectorFactory(challenge.manifestUrl);
      const session = { id: randomUUID(), userId: user.id, connector,
        origin: new URL(challenge.manifestUrl).origin, card: challenge.claim.card,
        challengeId: challenge.challengeId, revision: challenge.claim.revision,
        lifetime: new AbortController(), phase: "pairing" };
      sessions.set(session.id, session);
      byAccount.set(user.id, session.id);
      try {
        expiresIn(session, 120_000);
        connector.setConnectionNetwork(CONTACT_CARD_NETWORK);
        session.unsubscribe = connector.onStatusChange((connection) => {
          if (session.phase === "pairing" && connection) session.connection = connection;
        }, () => {
          if (session.phase === "pairing") failed(session, "Подключение отменено или кошелёк не в TON Testnet. Можно повторить.");
        });
        session.qr = await connector.connect(source, { request: { tonProof: challenge.payload },
          openingDeadlineMS: 30_000, signal: session.lifetime.signal });
        if (session.lifetime.signal.aborted) throw new CardSignatureError("Подключение кошелька прервано", 409);
        if (!session.qr) throw new CardSignatureError("Не удалось создать код подключения", 503);
        return snapshot(session);
      } catch (error) {
        retire(session);
        throw error;
      }
    },
    status(user, { id }) {
      const session = current(user, id);
      if (session.phase === "pairing" && session.connection) {
        const { account, connectItems } = session.connection;
        const proof = connectItems?.tonProof?.proof;
        try {
          if (!proof) throw new CardSignatureError("Кошелёк не предоставил подтверждение TON Proof");
          session.proven = signing.prove(user, { challengeId: session.challengeId, network: account.chain,
            wallet: { address: account.address, stateInit: account.walletStateInit,
              ...(account.publicKey ? { publicKey: account.publicKey } : {}) }, proof });
          session.phase = "ready";
          expiresIn(session, 299_000);
        } catch (error) {
          failed(session, error instanceof CardSignatureError ? error.message : "Не удалось проверить кошелёк");
        }
        session.connection = null;
      }
      if (session.phase === "signing" && session.signedData) {
        try {
          assertWallet(session, session.proven.address);
          session.bundle = signing.finish(user, { ticket: session.proven.ticket, signedData: session.signedData });
          session.phase = "signed";
          expiresIn(session, 15 * 60_000);
        } catch (error) {
          failed(session, error instanceof CardSignatureError ? error.message : "Не удалось проверить подпись");
        }
        session.signedData = null;
      }
      return snapshot(session);
    },
    sign(user, { id }) {
      const session = current(user, id);
      if (session.phase !== "ready") throw new CardSignatureError("Кошелёк ещё не готов к подписи", 409);
      assertWallet(session, session.proven.address);
      session.phase = "signing";
      session.error = null;
      Promise.resolve().then(() => session.connector.signData(session.proven.signPayload, { signal: session.lifetime.signal }))
        .then((signedData) => { if (!session.lifetime.signal.aborted) session.signedData = signedData; })
        .catch((error) => {
          if (session.lifetime.signal.aborted) return;
          session.phase = "ready";
          session.error = rejectedByWallet(error) ? "Действие отменено в кошельке. Можно повторить." : "Не удалось получить подпись из кошелька";
        });
      return snapshot(session);
    },
    prepare(user, { id, recovery }) {
      const session = current(user, id);
      if (session.phase !== "signed") throw new CardSignatureError("Сначала получите подписанную визитку", 409);
      assertWallet(session, session.bundle.wallet.address);
      if (typeof recovery !== "string" || !recovery.trim() || recovery.length > 128) {
        throw new CardSignatureError("Укажите адрес отдельного кошелька восстановления");
      }
      session.prepared = { ...prepareRegistryDeployment(session.bundle, recovery.trim(), { now: Math.floor(now() / 1000) }), id: randomUUID() };
      session.error = null;
      session.bundle = { ...session.bundle, registry: { network: CONTACT_CARD_NETWORK, address: session.prepared.address, codeHash: session.prepared.codeHash } };
      return snapshot(session);
    },
    register(user, { id, reviewId }) {
      const session = current(user, id);
      const review = session.prepared;
      if (session.phase !== "signed" || !review || review.id !== reviewId) throw new CardSignatureError("Откройте актуальный запрос записи", 409);
      if (review.transaction.validUntil <= Math.floor(now() / 1000)) throw new CardSignatureError("Транзакция устарела. Подготовьте запись ещё раз.", 409);
      assertWallet(session, review.owner);
      session.phase = "registering";
      session.error = null;
      const remaining = review.transaction.validUntil * 1000 - now();
      const signal = AbortSignal.any([session.lifetime.signal, AbortSignal.timeout(Math.max(1, remaining))]);
      expiresIn(session, Math.max(1000, remaining) + 10 * 60_000);
      Promise.resolve().then(() => session.connector.sendTransaction(review.transaction, { signal }))
        .then(() => { if (!session.lifetime.signal.aborted) session.phase = "submitted"; })
        .catch((error) => {
          if (session.lifetime.signal.aborted) return;
          const rejected = rejectedByWallet(error);
          session.phase = rejected ? "signed" : "unknown";
          session.error = rejected ? "Действие отменено в кошельке. Можно повторить."
            : "Ответ кошелька не получен. Проверьте запись в сети перед новым запросом.";
        });
      return snapshot(session);
    },
    cancel(user, { id }) {
      const session = ownerSession(user, id);
      if (session.phase === "registering") throw new CardSignatureError("Дождитесь ответа кошелька на запрос записи", 409);
      retire(session);
      return { cancelled: true };
    },
  };
}
