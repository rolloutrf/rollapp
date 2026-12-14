import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App, { ProfileSettingsModal, SessionContext, ToastContext } from "/src/App.jsx?profile-settings-fixture";
import { AppShell } from "@/modules/shell/app-shell.jsx";
import { ProfileEditorProvider } from "@/modules/profile/profile-editor.jsx";
import { PublicProfileHero } from "@/modules/profile/public-profile-hero.jsx";
import { MobileFormPages } from "@/components/mobile-form-pages";
import { useVisualViewport } from "@/hooks/use-visual-viewport";
import { api } from "@/modules/runtime/api.js";
import "../../src/styles.css";
import "../../src/index.css";

const mode = new URLSearchParams(location.search).get("state");
const fixtureUser = {
  id: "unsaved-profile", name: "Имя профиля", username: "profile", bio: "", hasYandex: mode !== "error", canInvite: true, memberNumber: null,
  accountType: "personal", enabledSpheres: ["wishlist"],
  enabledPlanningSections: [],
  ...(!["commerce", "commerce-route"].includes(mode) && {
    commercePreferences: { finance: true, transfers: true, fundraisers: true, certificates: true, marketplace: true },
  }),
  ...(mode === "hero" && {
    name: new URLSearchParams(location.search).get("name") || "Имя профиля",
    avatarUrl: "/api/media/01234567-89ab-4cde-8fab-0123456789ab",
  }),
  ...(mode === "storefront-avatar" && { accountType: "business", businessCategory: "seller", sellerSpace: "products" }),
  canViewTelegramWaitlist: mode === "telegram-waitlist",
  ...(mode === "commerce" && new URLSearchParams(location.search).has("business") && { accountType: "business" }),
  ...(mode === "business-card" && {
    accountType: "business", name: "Пример бизнеса", username: "example-business", profileSlug: "пример-бизнеса",
  }),
};
sessionStorage.setItem(`rollapp:virtual-card-sandbox:${fixtureUser.id}:legacy-fund`, JSON.stringify({
  version: 1, id: "DEMO-12345678", ownerId: fixtureUser.id, fundraiserId: "legacy-fund",
  initialBalance: 200, balance: 150, purchases: [{ id: "fixture-purchase", merchant: "Магазин", amount: 50 }],
}));
const recoverableIssue = { businessId: "fixture-shop", idempotencyKey: "01234567-89ab-4cde-8fab-0123456789aa" };
if (mode === "gifts-recovery") {
  sessionStorage.setItem(`rollapp:gift-intent:${fixtureUser.id}:${recoverableIssue.businessId}`, JSON.stringify({
    path: "/rolls/gift-cards", payload: recoverableIssue, label: "Карта выпущена. Теперь её можно пополнить.",
  }));
  window.giftRecoveryChecks = [];
  window.giftRecoveryPosts = [];
}
let openRouter = { available: true, configured: true, model: "fixture-model", keyHint: "…fixture" };
const inviteExpiry = new Date(Date.now() + 8 * 86_400_000).toISOString();
const inviteLink = "https://example.com/register#invite=fixture";
const longInviteEmail = `${"recipient".repeat(7)}@${"subdomain.".repeat(5)}example.com`;
let invites = Array.from({ length: 20 }, (_, index) => ({
  id: `old-${index}`, email: index === 18 ? longInviteEmail : `previous-${index}@example.com`,
  status: ["sent", "accepted", "pending", "failed"][index] ?? (index === 18 ? "sent" : "expired"),
  createdAt: "2026-11-15T12:00:00.000Z", expiresAt: inviteExpiry, canResend: index !== 3,
  ...(index === 0 || index === 18 ? { copyUrl: inviteLink } : {}),
}));
invites.push({
  id: "expired-0", email: "previous-0@example.com", status: "expired",
  createdAt: "2026-11-02T12:00:00.000Z", expiresAt: "2026-11-12T12:00:00.000Z",
});
let mcpKeys = [];
window.addMcpOAuthConnection = () => {
  mcpKeys.unshift({ id: "c".repeat(64), clientHost: "chatgpt.com", scope: "read", access: "workspace", expiresAt: "2030-01-01T00:00:00Z" });
};
let diskSync = { connected: true, hasNotes: true, enabled: false, pending: false, running: false, lastCompletedAt: null, error: null };
window.completeDiskSync = () => {
  diskSync = { ...diskSync, pending: false, running: false, lastCompletedAt: "2026-11-13T22:00:00Z" };
};
window.mcpKeyRequests = [];
window.nativePhoneApprovals = [];
// Explicit component-only transport; no API requests or database writes.
api.get = async (path) => {
  if (mode === "commerce-route" && path === "/me") return { user: fixtureUser };
  if (mode === "commerce-route" && path === "/dashboard") return { wishes: [], lists: [] };
  if (path === "/auth/native-device/config") return { enabled: true };
  if (path === "/me" && mode === "backup-result") return { user: fixtureUser };
  if (path === "/auth/phone/config" && mode === "backup-result") return { enabled: false };
  if (path === "/me/yandex-backup/f589bf34-5586-4456-aea6-83223dbbd052" && mode === "backup-result") {
    window.backupStatusRequested = true;
    return { status: window.backupReady ? new URLSearchParams(location.search).get("result") : "pending" };
  }
  if (path === "/auth/yandex/config") return { enabled: mode !== "error", diskBackupEnabled: !["error", "disk-sync"].includes(mode),
    diskProfileEnabled: mode === "disk-profile", diskSyncEnabled: mode === "disk-sync" };
  if (mode === "disk-sync" && path === "/me/disk-sync") return diskSync;
  if (mode === "disk-profile" && path === "/me/disk-profile") return { enabled: true, connected: true, active: Boolean(window.diskProfileSaved), available: Boolean(window.diskProfileSaved) };
  if (path === "/me/openrouter" && mode === "error") throw new Error("Fixture settings unavailable");
  if (path === "/me/openrouter") return openRouter;
  if (path === "/me/openrouter/models") return { models: [{ id: "fixture-model", name: "Fixture model" }] };
  if (path === "/me/telegram-waitlist" && fixtureUser.canViewTelegramWaitlist) {
    window.waitlistReads = (window.waitlistReads || 0) + 1;
    if (window.waitlistReads === 1) {
      await new Promise(resolve => { window.finishWaitlistRead = resolve; });
      throw new Error("Заявки временно недоступны");
    }
    if (window.waitlistReads === 2) return { entries: [] };
    return { entries: Array.from({ length: 24 }, (_, index) => ({
      username: index === 0 ? "a".repeat(32) : `fixture_visitor_${index}`,
      requestedAt: "2026-11-24T12:00:00.000Z",
    })) };
  }
  if (path === "/me/invites") {
    if (window.holdInviteHistory) {
      window.holdInviteHistory = false;
      await new Promise(resolve => { window.finishInviteHistory = resolve; });
      throw new Error("История приглашений временно недоступна");
    }
    return { invites: window.emptyInviteHistory ? [] : invites };
  }
  if (path === "/mcp/tokens") {
    if (window.rejectMcpKeyList) {
      window.rejectMcpKeyList = false;
      throw new Error("Ключи временно недоступны");
    }
    return { keys: mcpKeys };
  }
  if (path === "/dashboard/purchases") return { purchasePlans: [], wishes: [], subscriptions: [], purchaseCollaborations: [] };
  if (path.startsWith("/dashboard/purchase-month?")) return { totals: [], openTotals: [], limits: [] };
  if (path === "/rolls") {
    if (mode === "commerce") return {
      balance: 50, balances: { giftCards: "20" },
      fundraiserAccounts: [{ id: "fundraiser", title: "Сбор на подарок", status: "collecting", balance: 5, target: 20 }],
      transactions: [{ id: "grant", kind: "manual_grant", direction: "incoming", amount: 50, createdAt: "2026-09-23T10:07:00Z" }],
    };
    if (!window.finishWalletLoad) {
      await new Promise((resolve) => { window.finishWalletLoad = resolve; });
      throw new Error("Кошелёк временно недоступен");
    }
    return {
      balance: 23_999_870,
      fundraiserAccounts: [{ id: "funded", title: "Карта сбора", status: "funded", balance: 150, target: 150, card: { id: "TEST-00001234" } }],
      transactions: Array.from({ length: 16 }, (_, index) => ({
        id: String(index), kind: "manual_grant", direction: "incoming",
        amount: 1_000_000_000, createdAt: "2026-09-23T10:07:00Z",
      })),
    };
  }
  if (path === "/rolls/fundraiser-accounts/funded/history?offset=0") return {
    transactions: [{ id: "fundraiser:latest", kind: "fundraiser_reserve", direction: "incoming", fundraiserTitle: "Карта сбора", amount: 100, createdAt: "2026-09-23T10:07:00Z" }],
    nextOffset: 1,
  };
  if (path === "/rolls/fundraiser-accounts/funded/history?offset=1") return {
    transactions: [{ id: "fundraiser:older", kind: "fundraiser_reserve", direction: "incoming", fundraiserTitle: "Карта сбора", amount: 50, createdAt: "2026-09-23T09:00:00Z" }],
    nextOffset: null,
  };
  if (path.startsWith("/personal-offers")) {
    window.personalOfferReads = (window.personalOfferReads || 0) + 1;
    return { offers: [] };
  }
  if (mode === "gifts-recovery" && path === `/rolls/gift-cards/operations/issue/${recoverableIssue.idempotencyKey}`) {
    window.giftRecoveryChecks.push(path);
    return { card: null };
  }
  if (path === "/rolls/gift-cards") {
    window.giftCardReads = (window.giftCardReads || 0) + 1;
    if (mode === "gifts-empty" || (mode === "gifts-recovery" && !window.giftRecoveryPosts.length)) return { cards: [] };
    if (mode === "gifts-error" && window.giftCardReads === 1) {
      await new Promise((resolve) => { window.finishGiftLoad = resolve; });
      throw new Error("Подарочные карты временно недоступны");
    }
    const business = { id: "fixture-shop", username: "fixture-shop", name: "Магазин" };
    return { cards: [{ id: "60fbb943-6666-44a6-90f4-01234567a100", balance: 100, business }, { id: "60fbb943-6666-44a6-90f4-01234567f000", balance: 0, business }] };
  }
  throw new Error(`Unexpected fixture read: ${path}`);
};
const avatarId = "01234567-89ab-4cde-8fab-0123456789ab";
const avatarUrl = `/api/media/${avatarId}`;
api.post = async (path, data) => {
  if (path === "/auth/native-device/approve") {
    window.nativePhoneApprovals.push(data);
    if (data.code !== "ABCD-EFGH-JKMN") throw new Error("Fixture expected a normalized iPhone code");
    return { ok: true, platform: "ios" };
  }
  if (mode === "gifts-recovery" && path === "/rolls/gift-cards") {
    window.giftRecoveryPosts.push(data);
    if (data.businessId !== recoverableIssue.businessId || data.idempotencyKey !== recoverableIssue.idempotencyKey) {
      throw new Error("Fixture expected the original gift request");
    }
    return { card: { id: "empty-gift-card" } };
  }
  if (mode === "disk-sync" && path === "/me/disk-sync" && data.ownerId === fixtureUser.id) {
    window.diskSyncActions = [...(window.diskSyncActions ?? []), data.action];
    diskSync = { ...diskSync, enabled: data.action !== "disable", pending: data.action !== "disable", running: data.action !== "disable" };
    return diskSync;
  }
  if (mode === "disk-profile" && path === "/me/disk-profile" && data.ownerId === fixtureUser.id) {
    window.diskProfileAttempts = (window.diskProfileAttempts || 0) + 1;
    if (window.diskProfileAttempts === 1) throw new Error("Диск временно недоступен");
    window.diskProfileSaved = true;
    return { active: true, available: true, user: { ...fixtureUser, diskProfile: true } };
  }
  if (path === "/mcp/tokens") {
    window.mcpKeyRequests.push(data);
    const id = window.mcpKeyRequests.length.toString(16).padStart(64, "0");
    const key = { id, scope: data.scope, access: data.access, expiresAt: "2026-12-12T12:00:00.000Z" };
    mcpKeys = [key, ...mcpKeys];
    return { ...key, token: `rwmcp_${data.scope}_${"x".repeat(43)}` };
  }
  if (path === "/me/invites") {
    window.inviteRequests = (window.inviteRequests || 0) + 1;
    if (window.inviteRequests === 1) throw new Error("Отправка временно недоступна");
    invites = [{ id: String(window.inviteRequests), email: data.email, status: "sent", expiresAt: inviteExpiry }, ...invites];
    return { id: String(window.inviteRequests), email: data.email, expiresAt: invites[0].expiresAt };
  }
  const resendId = path.match(/^\/me\/invites\/([^/]+)\/resend$/)?.[1];
  if (resendId) {
    const previous = invites.find(invite => invite.id === resendId);
    if (!previous || data !== undefined) throw new Error("Unexpected invitation resend");
    window.inviteResendIds = [...(window.inviteResendIds ?? []), resendId];
    const failed = window.inviteResendIds.length === 1;
    if (failed) await new Promise(resolve => { window.finishInviteResend = resolve; });
    const invite = { ...previous, id: failed ? "resend-failed" : "resend-sent", status: failed ? "failed" : "sent" };
    invites = [invite, ...invites.map(row => !failed && row.email === previous.email && row.status === "sent" ? { ...row, status: "expired" } : row)];
    if (failed) throw new Error("Не удалось отправить приглашение");
    return invite;
  }
  if (mode === "openrouter" && path === "/me/openrouter" && openRouter.keyHint === "…fixture"
      && data.apiKey === "sk-or-v1-fixture_test_key" && data.model === "fixture-model") {
    openRouter = { ...openRouter, keyHint: "…fixture-saved" };
    return openRouter;
  }
  throw new Error("Unexpected fixture POST");
};
api.delete = async (path) => {
  if (path.startsWith("/mcp/tokens/")) {
    mcpKeys = mcpKeys.filter(({ id }) => path !== `/mcp/tokens/${id}`);
    return { ok: true };
  }
  if (mode === "avatar" && window.rejectAvatarSave && path === `/uploads/images/${avatarId}`) {
    window.rejectedAvatarReleased = true;
    return { ok: true };
  }
  if (mode === "openrouter" && path === "/me/openrouter" && openRouter.keyHint === "…fixture-saved") {
    openRouter = { available: true, configured: false };
    return openRouter;
  }
  throw new Error("Unexpected fixture DELETE");
};
api.uploadImage = async (file) => {
  if (mode !== "avatar" || file.type !== "image/png") throw new Error("Unexpected fixture upload");
  return { id: avatarId, imageUrl: avatarUrl };
};
api.patch = async (path, data) => {
  if (path === "/me" && (data.enabledSpheres || data.enabledPlanningSections || data.commercePreferences)) {
    if (data.commercePreferences) {
      window.profileCommerceSaves = [...(window.profileCommerceSaves || []), data.commercePreferences];
      if (window.rejectCommerceSave) throw new Error("Не удалось сохранить настройки");
      fixtureUser.commercePreferences = { ...fixtureUser.commercePreferences, ...data.commercePreferences };
    }
    if (Array.isArray(data.enabledSpheres)) {
      window.profileSphereSaves = [...(window.profileSphereSaves || []), data.enabledSpheres];
      fixtureUser.enabledSpheres = [...data.enabledSpheres];
    }
    if (Array.isArray(data.enabledPlanningSections)) {
      window.profilePlanningSaves = [...(window.profilePlanningSaves || []), data.enabledPlanningSections];
      fixtureUser.enabledPlanningSections = [...data.enabledPlanningSections];
    }
    return { user: { ...fixtureUser } };
  }
  if (mode === "avatar" && path === "/me" && JSON.stringify(data) === JSON.stringify({ avatarUrl })) {
    if (window.rejectAvatarSave) throw Object.assign(new Error("Fixture rejected photo"), { status: 400 });
    return { user: { id: "unsaved-profile", name: "Имя профиля", username: "profile", bio: "", hasYandex: true, avatarUrl } };
  }
  if (mode !== "save" || path !== "/me" || JSON.stringify(data) !== '{"name":"Сохранённое имя"}') throw new Error("Unexpected fixture save");
  return { user: { ...data } };
};
function Fixture() {
  useVisualViewport();
  const [open, setOpen] = useState(true);
  const [savedName, setSavedName] = useState("");
  const [user, setUser] = useState(fixtureUser);
  return <SessionContext.Provider value={{ user, setSession: () => {} }}><ToastContext.Provider value={() => {}}><MobileFormPages>
    {mode === "hero" && <ProfileEditorProvider>
      <AppShell wishlistChrome><div aria-hidden="true" style={{ height: "120vh" }} /></AppShell>
    </ProfileEditorProvider>}
    {mode === "storefront-avatar" && <ProfileEditorProvider>
      <main className="app-layout app-layout--dark">
        <PublicProfileHero profile={user} user={user} isOwner businessStorefront activeSpace="products" />
      </main>
    </ProfileEditorProvider>}
    {savedName && <output>{savedName}</output>}
    {user.avatarUrl && mode !== "hero" && <output>Фото сохранено</output>}
    {!["hero", "storefront-avatar"].includes(mode) && open && <ProfileSettingsModal user={user} onClose={() => setOpen(false)} onProfileUpdated={setUser} onSaved={(saved) => { setSavedName(saved.name); setOpen(false); }} />}
  </MobileFormPages></ToastContext.Provider></SessionContext.Provider>;
}
createRoot(document.getElementById("root")).render(
  <BrowserRouter>{["backup-result", "commerce-route"].includes(mode) ? <React.StrictMode><App /></React.StrictMode> : <Fixture />}</BrowserRouter>,
);
