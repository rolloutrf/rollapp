import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { api } from "../../src/modules/runtime/api.js";
import { SessionContext } from "../../src/modules/auth/session.jsx";
import { GroupDialog } from "../../src/components/group-dialog";
import { RollsWallet } from "../../src/modules/payments/rolls-wallet.jsx";
import { WishGroupHeader } from "../../src/components/wish-group-fundraiser";
import { useVisualViewport } from "../../src/hooks/use-visual-viewport";
import "../../src/styles.css";
import "../../src/index.css";

// Isolated component fixture; no database or HTTP API is used.
const params = new URLSearchParams(location.search);
const mode = params.get("mode") || "owner";
const viewerId = "fixture-user";
const viewer = { id: viewerId, commercePreferences: { finance: true, fundraisers: mode !== "disabled" } };
const group = { id: `fundraising-${mode}`, title: "Часы для путешествий", space: params.get("space") || "products" };
const paused = ["closed", "closed-owner"].includes(mode);
let fund = ["empty", "hidden"].includes(mode) ? null : { id: `fund-${mode}`, raised: 250, target: 1000, contributors: 2, accepting: !paused, status: paused ? "closed" : "active" };
if (["completed", "completed-owner", "card-storage"].includes(mode)) fund = { ...fund, raised: 1000, accepting: false, status: "completed" };
const saved = sessionStorage.getItem(`fixture:${mode}`);
if (saved) fund = JSON.parse(saved);
window.fundraisingCalls = [];
window.fundraisingReads = [];
const ownsFund = ["owner", "empty", "closed-owner", "completed-owner", "card-storage"].includes(mode);
const account = () => !fund ? null : {
  id: fund.id, title: group.title, target: fund.target, balance: fund.raised, legacyAmount: 0,
  status: fund.status === "completed" ? "funded" : fund.accepting ? "collecting" : "paused",
  card: fund.status === "completed" ? { id: `TEST-${fund.id}`, provider: "emulator" } : null,
};
if (["storage", "card-storage"].includes(mode)) {
  const original = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    if (key.startsWith("rollapp:group-contribution:") || (mode === "card-storage" && key.startsWith("rollapp:virtual-card-sandbox:"))) throw new DOMException("Storage unavailable");
    return original.call(this, key, value);
  };
}
const request = {
  async get(path) {
    window.fundraisingReads.push(path);
    if (mode === "loading") await new Promise(resolve => { window.releaseFundraisingRead = resolve; });
    if (mode === "error" && window.fundraisingReads.length === 1) throw new Error("Не удалось загрузить сбор");
    return { fundraiser: fund, account: ownsFund ? account() : undefined, accountsAvailable: true, isOwner: ownsFund, signedIn: mode !== "guest", balance: 500 };
  },
  async post(path, input) {
    window.fundraisingCalls.push({ path, input });
    if (!path.endsWith("contributions")) { fund = { id: "fund", raised: 0, target: input.target, contributors: 0, accepting: true, status: "active" }; return { fundraiser: fund }; }
    const previous = sessionStorage.getItem(`fixture-key:${mode}`);
    if (!previous) {
      fund = { ...fund, raised: fund.raised + input.amount, contributors: fund.contributors + 1 };
      if (fund.raised === fund.target) fund = { ...fund, accepting: false, status: "completed" };
      sessionStorage.setItem(`fixture-key:${mode}`, input.idempotencyKey);
      sessionStorage.setItem(`fixture:${mode}`, JSON.stringify(fund));
      if (["lost", "lost-denied"].includes(mode)) throw new Error("Соединение прервано после отправки");
    } else if (previous !== input.idempotencyKey) throw new Error("Duplicate request key changed");
    if (mode === "lost-denied") throw Object.assign(new Error("Доступ к группе изменился"), { status: 404 });
    return { fundraiser: fund, replayed: Boolean(previous) };
  },
  async patch(path, input) {
    window.fundraisingCalls.push({ path, input });
    if (window.holdFundraisingPatch) await new Promise(resolve => { window.releaseFundraisingPatch = resolve; });
    const complete = fund.raised === input.target;
    fund = { ...fund, ...input, accepting: !complete && input.accepting, status: complete ? "completed" : input.accepting ? "active" : "closed" };
    return { fundraiser: fund };
  },
};
function Fixture() {
  useVisualViewport();
  const [groupOpen, setGroupOpen] = useState(true);
  return groupOpen && <GroupDialog onClose={() => setGroupOpen(false)} className="wish-group-open" aria-label="Группа часов">
    <WishGroupHeader
      group={group}
      viewerId={viewerId}
      shareToken="fixture token"
      shareUrl={new URL(`?fundraiser=${group.id}`, location.href).href}
      request={request}
      description="6 желаний"
    />
    <div className="wish-grid snippet-grid">{Array.from({ length: 6 }, (_, i) => <div key={i} className="flex min-w-0 flex-col gap-2"><div className="aspect-square rounded-2xl bg-muted" /><span>Часы {i + 1}</span></div>)}</div>
  </GroupDialog>;
}

api.get = async path => {
  if (path === "/dashboard/purchases") return { purchasePlans: [], wishes: [], subscriptions: [], purchaseCollaborations: [] };
  if (path.startsWith("/dashboard/purchase-month?")) return { totals: [], openTotals: [], limits: [] };
  if (path === "/rolls") return { balance: 500, transactions: [], features: {}, fundraiserAccounts: [
    ...(ownsFund && fund ? [account()] : []),
    { id: "another-fund", title: "Второй сбор", balance: 25, target: 100, status: "collecting" },
  ] };
  if (path === `/rolls/fundraiser-accounts/${fund?.id}/history?offset=0`) return { transactions: [], nextOffset: null };
  if (path === "/rolls/fundraiser-accounts/another-fund/history?offset=0") return {
    transactions: [{ id: "fundraiser:second", kind: "fundraiser_reserve", fundraiserTitle: "Второй сбор", direction: "incoming", amount: 25, createdAt: "2026-12-01T10:00:00Z" }], nextOffset: null,
  };
  if (path === "/personal-offers") return { offers: [] };
  throw new Error(`Unexpected fixture request: ${path}`);
};

createRoot(document.getElementById("root")).render(<SessionContext.Provider value={{ user: mode === "guest" ? null : viewer }}><MemoryRouter><Routes>
  <Route path="/" element={<Fixture />} />
  <Route path="/app/rolls" element={<RollsWallet user={viewer} />} />
</Routes></MemoryRouter></SessionContext.Provider>);
