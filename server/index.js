import { verifyWishDemandSchema } from "./modules/wishlist/wish-demand-schema.js";
import { internalSpherePageUrl, spherePageUrl } from "../shared/modules/shell/sphere-page-urls.js";
import { publicProfileRoute, renamedProfileLocation } from "../shared/modules/profile/profile-links.js";
import { findProfileForAddress, invalidateProfileDirectory, profileAddress, profileDirectory, saveProfileAddress } from "./modules/profile/profile-addresses.js";
import { listSpaceValues } from "./modules/categories/wish-spaces.js";
import { sphereApiOwner } from "../shared/modules/shell/applications.js";
import { localizedPageUrl } from "../shared/modules/shell/page-urls.js";
import { applicationSessionCookies, readBrowserSessionCookies, sphereSessionDestination } from "./modules/auth/application-sessions.js";
import { applicationRuntime, requireApplicationApi } from "./modules/runtime/application-runtime.js";
import { registerMessengerRoutes } from "./messenger.js";

import { registerAssistantWishlistSortRoute } from "./modules/assistant/assistant-wishlist-sort.js";
import { registerMessengerAssistantRoute } from "./modules/assistant/messenger-assistant.js";
import { flushPreviewSubscriptionNotifications, registerNotificationRoutes } from "./modules/notifications/notifications.js";
import { previewSubscriptionNotificationsEnabled } from "./modules/notifications/preview-notifications-config.js";
import { createPreviewSubscriptionWorker } from "./modules/notifications/preview-subscription-worker.js";
import { registerFriendMapRoutes } from "./modules/map/friend-map.js";
import { friendMapSchemaAvailable } from "./modules/map/friend-map-schema.js";
import { mapFrameContentSecurityPolicy } from "./modules/map/map-frame-csp.js";

import { registerStoryRoutes } from "./stories.js";
import { createYandexDiskClient, DiskNotesError, getYandexDiskConfig } from "./modules/runtime/yandex-disk.js";
import { connectYandexDiskOnLogin } from "./modules/runtime/yandex-disk-login.js";
import { createDiskProfileStorage, editableProfile, patchEditableProfile, profileDiskConflict, profileDiskEnabled } from "./modules/profile/yandex-disk-profile.js";
import { registerYandexDiskNotesRoutes } from "./modules/planning/yandex-disk-notes-routes.js";
import { registerYandexDiskSyncRoutes, startYandexDiskSync, verifyYandexDiskSyncSchema } from "./modules/runtime/yandex-disk-sync.js";
import { initializeRuntimeDatabase } from "./modules/runtime/database-startup.js";
import { publicMood, registerProfileMoodRoutes, verifyProfileMoodAvailability } from "./modules/profile/profile-mood.js";
import { normalizeWaitlistTelegram, TELEGRAM_WAITLIST_ENABLED } from "../shared/modules/identification/telegram-waitlist.js";
import { canViewTelegramWaitlist, registerTelegramWaitlistReader, TELEGRAM_WAITLIST_KEY_PREFIX } from "./modules/auth/telegram-waitlist.js";
import { registerPrivateFiles } from "./private-files.js";
import { createYandexBackupJobs, uploadYandexBackup } from "./modules/profile/yandex-disk-backup.js";
import { registerYouTubeThumbnailRoutes } from "./modules/media-import/youtube-thumbnails.js";
import { registerPublicPreviewImage } from "./modules/media-import/public-preview-image.js";
import { isTelegramAvatarCdnUrl, telegramChannelAvatarUrl } from "../shared/modules/media-import/telegram-channel.js";
import { imageIsInUse } from "./modules/media-import/image-usage.js";
import { lockProfileUsernames, preserveProfileUsername, findProfileByUsername } from "./modules/profile/profile-aliases.js";
import { profileWishlistLinksPatchSchema } from "./modules/profile/profile-wishlists.js";
import { privateSphereFromRequest, profileSpheresPatchSchema } from "./modules/profile/profile-spheres.js";
import { mergeProfileSectionPreferences, profileCommercePatchSchema, readCommercePreferences, saveCommercePreferences } from "./modules/profile/profile-commerce.js";
import { profilePlanningSectionsPatchSchema, saveProfilePlanningSections } from "./modules/profile/profile-planning.js";
import { externalWishlistLinks } from "../shared/modules/profile/external-wishlists.js";
import { hasEnabledOptionalSpheres, isSphereEnabled, normalizeEnabledSpheres } from "../shared/modules/profile/profile-spheres.js";
import { normalizeEnabledPlanningSections } from "../shared/modules/profile/profile-planning.js";

import "dotenv/config";
import compression from "compression";
import cookieParser from "cookie-parser";
import express from "express";
import { registerAndroidAssetLinks } from "./android-asset-links.js";
import helmet from "helmet";
import { registerTonConnectRoutes, TON_CONNECT_BRIDGE_ORIGINS } from "./modules/payments/ton-connect.js";
import { registerTonContactCardRoutes } from "./modules/contacts/ton-contact-cards.js";
import { registerTonBalanceRoutes } from "./modules/payments/ton-balance.js";
import { registerTonRollsRoutes } from "./modules/payments/roll-ton.js";
import { startTonPaymentPolling } from "./modules/payments/ton-payment-poller.js";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { initializeDatabase } from "./schema.js";
import { isMemoryDatabase, pool, query, transaction } from "./db.js";
import { addDefaultFriend } from "./modules/social/default-friend.js";
import { enrollWishRewards } from "./modules/loyalty/roll-rewards.js";
import { ensureRollWallet } from "./modules/payments/rolls.js";
import { registerRollsRoutes } from "./modules/payments/rolls-routes.js";

import { registerCdekRoutes } from "./modules/delivery/cdek-routes.js";
import { registerPersonalOfferRoutes } from "./personal-offers.js";
import { registerBusinessMarketplaceRoutes } from "./modules/catalog-marketplace/business-marketplace.js";
import { registerPlaceListingRoutes } from "./modules/catalog-marketplace/place-listings.js";
import { registerNeedRewardsRoutes, startNeedRewardSettlementWorker } from "./modules/loyalty/need-rewards.js";
import { checkRewardProofRuntime, startRewardProofWorker } from "./modules/loyalty/reward-proof-queue.js";

import { formatEventDate, mapWish } from "./modules/wishlist/wish-projection.js";
import { wishSaleIdForWish, wishSaleStateByWishId } from "./modules/wishlist/wish-sales.js";
import { activeWishlistListing } from "./modules/wishlist/listing-publication.js";
import { isWishSaleSpace } from "../shared/modules/wishlist/wishlist-business.js";
import { startPurchasePriceChecks } from "./modules/wishlist/purchase-price-watch.js";
import { registerPlanningRoutes } from "./modules/planning/planning.js";
import { planningCanvasError, planningCanvasPath, registerPlanningCanvasRoutes, verifyPlanningCanvasSchema } from "./modules/planning/planning-canvas.js";
import { createRollappMcpHttp } from "./modules/runtime/mcp-http.js";
import { registerNotesRoutes } from "./modules/planning/notes.js";
import { registerCalendarDeviceRoutes } from "./modules/calendar/calendar-device.js";
import { registerSubscriptionExchangeRates } from "./modules/calendar/subscription-exchange-rates.js";
import { registerProfilePublicationRoutes } from "./modules/profile/profile-publications.js";
import { notificationDeliveryConfig, queueBookingNotification } from "./modules/notifications/notification-delivery.js";
import { getEmailConfig, sendPasswordResetEmail } from "./modules/auth/email.js";
import { sendAccountInviteEmail } from "./modules/auth/email.js";
import {
  accountInviteShareToken, canRegisterInvitedAccount, confirmAccountInviteDelivery, drawAvailableNumber, findActiveAccountInvite, formatMemberNumber,
  INVITE_DELIVERY_WINDOW_MS, isAccountInviteToken, lockMembership, prepareAccountInvite, readRegistrationInvite, requireMemberNumberAccount,
} from "./modules/auth/invites.js";
import { startMemberTonAnchor } from "./member-ton-anchor.js";

import { externalCatalogItemFromRow } from "./modules/catalog-marketplace/external-catalog.js";

import { resolveOhMyWishesItem } from "./modules/catalog-marketplace/ohmywishes-brands.js";

import { canonicalCatalogUrl, catalogActionKey, catalogIdentityKey, externalCatalogReference } from "./modules/catalog-marketplace/wish-catalog.js";

import { vehicleCatalog } from "./modules/catalog-marketplace/vehicle-catalog.js";
import { fetchPublicHtml, fetchPublicJson } from "./modules/media-import/metadata-fetch.js";

import { resolveRetailerMetadata } from "./modules/media-import/retailer-metadata.js";

import { userCredentialsConfigured } from "./modules/auth/user-credentials.js";
import { resolveAiCredential, sharedAiConfigured } from "./ai-provider.js";

import { yandexAiConfig } from "./modules/assistant/yandex-ai.js";

import { readOpenRouterCredential, registerOpenRouterRoutes } from "./modules/assistant/openrouter-routes.js";
import { createRateLimit } from "./modules/runtime/rate-limit.js";

import { contactFromOverride } from "./modules/contacts/contacts.js";
import {
  mergeLabReportsByDate,
} from "./lab-results.js";
import { LAB_PDF_MAX_BYTES } from "./modules/health/lab-pdf.js";
import { identityReportForDisplay, parseIdentityPdf } from "./modules/identity/identity-report-pdf.js";
import { IDENTITY_PDF_LAYOUT_VERSION } from "./modules/identity/identity-report-layout.js";

import {
  previewBackfillPatch,
  resolvePreviewBackfillMetadata,
  selectPreviewBackfillCandidates,
} from "./modules/wishlist/preview-backfill.js";
import { parseTelegramChannelMetadata, parseVkVideoEmbedThumbnail, parseVkVideoEmbedUrl, parseVkVideoMetadata, parseYandexMapsMetadata, vkVideoOembedUrl } from "./modules/media-import/metadata.js";
import {
  createOtpCode,
  digestIp,
  digestOtp,
  digestPhone,
  getPhoneAuthPolicy,
  maskPhone,
  normalizeRussianPhone,
  phoneLast4,
  PHONE_OTP_CODE_LENGTH,
  requirePhoneAuthSecret,
  verifyOtpDigest,
} from "./modules/identification/phone-auth.js";
import { isReservedProfileUsername, legacyProfileTarget, profileUsernameCandidates } from "./modules/profile/profile-paths.js";
import { createSessionToken, hashPassword, hashToken, slugify, verifyPassword } from "./modules/auth/security.js";
import { createAccountSessions, requireExpectedAccount, savedSessionsCookie, sessionCookie } from "./modules/auth/account-sessions.js";
import { registerAndroidAuthRoutes } from "./modules/auth/android-auth.js";
import { registerNativeDeviceAuthRoutes } from "./modules/auth/native-device-auth.js";
import { configuredTrustedOrigins, isTrustedRequestOrigin } from "./modules/runtime/trusted-origins.js";
import { canonicalSphereSection, isSphereSection, sphereSectionStorageScope } from "../shared/modules/access/sphere-sharing.js";
import { BUSINESS_CATEGORIES, BUSINESS_OFFER_SPHERES, canBusinessAccessSection } from "../shared/modules/catalog-marketplace/business-accounts.js";
import { registrationAccountSchema } from "./modules/catalog-marketplace/business-accounts.js";
import { readBusinessAccessSnapshot } from "./modules/access/business-access.js";
import { brandOfferScope, registerBrandOfferConsentRoutes } from "./modules/access/brand-offer-consent.js";
import { wishlistProfileGrant, wishlistWishVisibility } from "./modules/wishlist/wishlist-profile-access.js";
import { getSmsConfig, sendSms } from "./modules/identification/sms.js";
import {
  getTelegramAuthConfig,
  safeSecretEqual,
  TelegramInitDataError,
  validateTelegramInitData,
} from "./modules/identification/telegram-auth.js";
import { getTelegramBotRuntimeConfig, startTelegramBotPolling, telegramLaunchReply } from "./modules/runtime/telegram-bot.js";
import { createStarsUpdateHandler } from "./modules/payments/roll-stars.js";
import {
  createYandexAuthorization,
  exchangeYandexCode,
  fetchYandexProfile,
  getYandexAuthConfig,
  readYandexAuthorization,
  safeOauthReturnPath,
  yandexRegistrationReturnPath,
  YandexAuthError,
} from "./modules/identification/yandex-auth.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const port = Number(process.env.PORT || 8080);
const isProduction = process.env.NODE_ENV === "production";
const notificationToken = process.env.ROLLAPP_EVE_NOTIFICATION_TOKEN;
const notificationsConfigured = Boolean(notificationToken?.length >= 32);
const previewSubscriptionNotifications = previewSubscriptionNotificationsEnabled();
const previewSubscriptionWorker = previewSubscriptionNotifications ? createPreviewSubscriptionWorker({
  file: path.resolve(__dirname, "../.dev-subscription-reminders.json"),
  flush: ownerIds => query(flushPreviewSubscriptionNotifications, [ownerIds]),
  onError: () => console.warn("[preview-subscriptions] Scheduled reminder check failed"),
}) : null;
const notificationDelivery = notificationDeliveryConfig();
const { id: applicationId, sphere: sphereApplication } = applicationRuntime(process.env);
const nativeDeviceAuthEnabled = isProduction && !sphereApplication && process.env.ROLLAPP_NATIVE_DEVICE_AUTH_ENABLED === "true";
let profileMoodAvailable = false;
let diskSyncAvailable = false;
let friendMapAvailable = false;
let planningCanvasAvailable = false;
let diskSyncWorker;
const wakeDiskSync = () => diskSyncWorker?.wake();
const moodColumns = () => profileMoodAvailable ? ",u.account_type,u.mood_level,u.mood_public" : "";
const trustedAppOrigins = configuredTrustedOrigins(process.env.APP_ORIGIN);
const mcpHttp = createRollappMcpHttp({ query, trustedOrigins: trustedAppOrigins, publicHost: process.env.PUBLIC_HOST });
let memberAnchor = { kick() {} };
const domainCookies = applicationSessionCookies(process.env);
const { setAuthenticatedSession, registerAccountRoutes, promoteLegacySession, clearActiveSession } =
  createAccountSessions({ query, sessionCookieOptions, domainCookies });
const yandexOauthCookiePrefix = "rw_yandex_oauth_";
const uploadedMediaUrlPattern = /^\/api\/media\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const avatarUrlSchema = z.union([
  z.literal(""),
  z.string().max(2000).url(),
  z.string().max(2000).refine((value) => {
    if (uploadedMediaUrlPattern.test(value)) return true;
    if (!value.startsWith("/avatars/")) return false;
    const segments = value.slice("/avatars/".length).split("/");
    return segments.length > 0 && segments.every((segment) => /^[a-z0-9_-][a-z0-9._-]*$/i.test(segment));
  }),
]);
const birthdaySchema = z.string().date().refine(
  (value) => value <= new Date().toISOString().slice(0, 10),
  { message: "Дата рождения не может быть в будущем" },
);
const phoneRequestSchema = z.object({
  phone: z.string().trim().min(10).max(64),
}).strict();
const phoneVerifySchema = z.object({
  challengeId: z.string().uuid(),
  code: z.string().regex(/^\d{6}$/),
}).strict();
const telegramInitDataSchema = z.object({
  initData: z.string().min(1).max(16_384),
}).strict();
const educationListIdSchema = z.union([z.literal(""), z.string().uuid()]).optional().default("");
const educationItemListMoveSchema = z.object({
  listId: z.union([z.literal(""), z.string().uuid()]),
}).strict();
const courseGroupPatchSchema = z.object({
  title: z.string().trim().min(1).max(60),
}).strict();
const courseGroupMoveSchema = z.object({
  listId: z.union([z.literal(""), z.string().uuid()]),
}).strict();
const educationItemGroupCreateSchema = z.object({
  itemIds: z.array(z.string().trim().min(1).max(200)).length(2),
  listId: educationListIdSchema,
}).strict().superRefine(({ itemIds }, context) => {
  if (new Set(itemIds).size !== 2) {
    context.addIssue({ code: "custom", path: ["itemIds"], message: "Выберите два разных элемента" });
  }
});
const educationItemGroupAddSchema = z.object({
  itemId: z.string().trim().min(1).max(200),
}).strict();
const optionalEducationTimeSchema = z.union([z.literal(""), z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)]);

async function lockCustomIdentityReport(client, userId, section) {
  if (!section.startsWith("custom-")) return null;
  const result = await client.query(
    "SELECT report_json FROM identity_generated_reports WHERE user_id=$1 AND section=$2 FOR UPDATE", [userId, section],
  );
  if (!result.rowCount) {
    const error = new Error("Тест не найден");
    error.code = "IDENTITY_TEST_NOT_FOUND";
    throw error;
  }
  return parseStoredJson(result.rows[0].report_json);
}

app.set("trust proxy", 1);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      mediaSrc: ["'self'", "blob:"],
      imgSrc: ["'self'", "data:", "https:"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      scriptSrc: ["'self'", "https://telegram.org"],
      connectSrc: ["'self'", ...TON_CONNECT_BRIDGE_ORIGINS],
      fontSrc: ["'self'", "data:"],
      frameSrc: ["'self'", "https://yandex.ru"],
      frameAncestors: ["'self'", "https://web.telegram.org", "https://*.telegram.org"],
    },
  },
  crossOriginResourcePolicy: { policy: "cross-origin" },
  frameguard: false,
}));
app.use(compression());
if (sphereApplication) app.use("/api", requireApplicationApi(applicationId));
app.use("/api/planning/notes", express.json({ limit: "2mb" }));
app.use(planningCanvasPath, express.json({ limit: "6mb" }));
app.use("/api/calendar-device/snapshot", express.json({ limit: "4mb" }));
app.use("/api/me/browser-wishlist-import", express.json({ limit: "3mb" }));
app.post("/api/profile/:username/calendar", express.json({ limit: "512kb" }));
app.use(express.json({ limit: "256kb" }));
app.use(cookieParser());
if (domainCookies) app.use(readBrowserSessionCookies(domainCookies));
registerTonConnectRoutes(app);
registerYouTubeThumbnailRoutes(app);
registerPublicPreviewImage(app, "/api/media/telegram-avatar/:key", {
  sourceFor: telegramChannelAvatarUrl,
  allowRedirect: isTelegramAvatarCdnUrl,
});

const authRateLimit = createRateLimit({ windowMs: 15 * 60 * 1000, max: 20 });
const waitlistRateLimit = createRateLimit({ windowMs: 15 * 60 * 1000, max: 10 });
const inviteRateLimit = createRateLimit({ windowMs: 15 * 60 * 1000, max: 20, key: (req) => req.user.id });
const inviteValidationRateLimit = createRateLimit({ windowMs: 15 * 60 * 1000, max: 60 });
const contactCardRateLimit = createRateLimit({ windowMs: 60 * 1000, max: 30 });
const passwordResetRequestRateLimit = createRateLimit({
  windowMs: Math.min(60 * 60, Math.max(60, Number.parseInt(process.env.PASSWORD_RESET_IP_WINDOW_SECONDS || "900", 10) || 900)) * 1_000,
  max: Math.min(1_000, Math.max(1, Number.parseInt(process.env.PASSWORD_RESET_IP_REQUEST_LIMIT || "20", 10) || 20)),
});
const metadataRateLimit = createRateLimit({ windowMs: 5 * 60 * 1000, max: 40 });
const imageUploadRateLimit = createRateLimit({ windowMs: 15 * 60 * 1000, max: 30 });
const labPdfUploadRateLimit = createRateLimit({ windowMs: 15 * 60 * 1000, max: 10 });
const imageUploadBody = express.raw({
  type: ["image/jpeg", "image/png", "image/webp"],
  limit: "8mb",
});
const labPdfUploadBody = express.raw({
  type: ["application/pdf", "application/octet-stream"],
  limit: LAB_PDF_MAX_BYTES,
});
const mutationLocks = new Map();
const backgroundTasks = new Set();
const yandexBackupJobs = createYandexBackupJobs({
  upload: (options) => uploadYandexBackup({ ...options, transaction }),
});
const imageMimeTypes = new Set(["image/jpeg", "image/png", "image/webp"]);

function detectImageMimeType(buffer) {
  if (!Buffer.isBuffer(buffer)) return "";
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return "image/png";
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") {
    return "image/webp";
  }
  return "";
}

async function withMutationLock(key, callback) {
  const previous = mutationLocks.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => { release = resolve; });
  mutationLocks.set(key, current);
  await previous;
  try {
    return await callback();
  } finally {
    release();
    if (mutationLocks.get(key) === current) mutationLocks.delete(key);
  }
}

function trackBackgroundTask(task) {
  backgroundTasks.add(task);
  void task.finally(() => backgroundTasks.delete(task));
}

async function resolveVkVideoMetadata(metadataUrl) {
  const { json } = await fetchPublicJson(vkVideoOembedUrl(metadataUrl));
  const metadata = parseVkVideoMetadata(json, metadataUrl);
  const embedUrl = parseVkVideoEmbedUrl(json);
  if (!embedUrl) return metadata;

  try {
    const { html } = await fetchPublicHtml(embedUrl);
    const imageUrl = parseVkVideoEmbedThumbnail(html);
    return imageUrl ? { ...metadata, imageUrl } : metadata;
  } catch {
    return metadata;
  }
}

async function backfillWishPreviews(userId) {
  const missing = await query(
    `SELECT w.id,w.url,w.image_url,w.description,
       (
         w.space='food'
         OR EXISTS (
           SELECT 1
           FROM wishlist_wishes ww
           JOIN wishlists l ON l.id=ww.wishlist_id
           WHERE ww.wish_id=w.id AND l.space='food'
         )
       ) AS is_food,
       (
         w.space='places'
         OR EXISTS (
           SELECT 1
           FROM wishlist_wishes ww
           JOIN wishlists l ON l.id=ww.wishlist_id
           WHERE ww.wish_id=w.id AND l.space='places'
         )
       ) AS is_place,
       (
         w.space='media'
         OR EXISTS (
           SELECT 1
           FROM wishlist_wishes ww
           JOIN wishlists l ON l.id=ww.wishlist_id
           WHERE ww.wish_id=w.id AND l.space='media'
         )
       ) AS is_media
     FROM wishes w
     WHERE w.user_id=$1 AND w.url<>''
       AND (
         w.image_url=''
         OR (
           w.image_url LIKE 'https://%.okcdn.ru/getVideoPreview%'
           AND w.image_url LIKE '%fn=vid_s%'
         )
         OR (
           btrim(w.description)=''
           AND (
             w.space='places'
             OR EXISTS (
               SELECT 1
               FROM wishlist_wishes ww
               JOIN wishlists l ON l.id=ww.wishlist_id
               WHERE ww.wish_id=w.id AND l.space='places'
             )
             OR (
               (w.url ILIKE 'https://t.me/%' OR w.url ILIKE 'http://t.me/%' OR w.url ILIKE 'https://telegram.me/%' OR w.url ILIKE 'http://telegram.me/%')
               AND (
                 w.space='media'
                 OR EXISTS (
                   SELECT 1
                   FROM wishlist_wishes ww
                   JOIN wishlists l ON l.id=ww.wishlist_id
                   WHERE ww.wish_id=w.id AND l.space='media'
                 )
               )
             )
           )
         )
       )
       AND (
         w.space IN ('food','places','media')
         OR EXISTS (
           SELECT 1
           FROM wishlist_wishes ww
           JOIN wishlists l ON l.id=ww.wishlist_id
           WHERE ww.wish_id=w.id AND l.space IN ('food','places','media')
         )
       )
     ORDER BY w.created_at DESC,w.id
     LIMIT 500`,
    [userId],
  );
  const candidates = selectPreviewBackfillCandidates(missing.rows);
  let cursor = 0;
  let updated = 0;
  let failed = 0;

  const worker = async () => {
    while (cursor < candidates.length) {
      const row = candidates[cursor];
      cursor += 1;
      try {
        const metadata = await resolvePreviewBackfillMetadata(row, {
          resolveRetailerMetadata,
          fetchPublicHtml,
          parseYandexMapsMetadata,
          resolveVkVideoMetadata,
          parseTelegramChannelMetadata,
        });
        const patch = previewBackfillPatch(row, metadata);
        if (!patch.changed) continue;
        const saved = await query(
          "UPDATE wishes SET image_url=$1,description=$2 WHERE id=$3 AND user_id=$4 AND url=$5 AND image_url=$6 AND description=$7",
          [patch.imageUrl, patch.description, row.id, userId, row.url, row.image_url, row.description],
        );
        updated += saved.rowCount;
      } catch {
        failed += 1;
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(3, candidates.length) }, () => worker()));
  return { checked: candidates.length, updated, failed };
}

function cleanUser(row) {
  if (!row) return null;
  const accountType = row.account_type || "personal";
  const enabledSpheres = normalizeEnabledSpheres(row.enabled_spheres, accountType);
  return {
    id: row.id,
    email: row.email,
    username: row.username,
    name: row.name,
    accountType,
    businessCategory: row.business_category ?? null,
    sellerSpace: row.seller_space ?? null,
    memberNumber: formatMemberNumber(row.member_number),
    canInvite: Boolean(row.can_invite),
    bio: row.bio,
    birthday: row.birthday,
    avatarUrl: row.avatar_url,
    publicMood: profileMoodAvailable ? publicMood(row) : null,
    wishlistLinks: externalWishlistLinks(row.wishlist_links),
    hasPhone: Boolean(row.phone_hash && row.phone_verified_at),
    phoneMasked: row.phone_hash && row.phone_verified_at ? maskPhone(row.phone_last4) : null,
    hasYandex: Boolean(row.has_yandex),
    ...(row.disk_profile_head && { diskProfile: true }),
    enabledSpheres,
    canDiscoverSpheres: hasEnabledOptionalSpheres({ enabledSpheres }),
    createdAt: row.created_at,
  };
}

async function cleanAuthenticatedUser(row) {
  if (!row) return null;
  const moodLevel = profileMoodAvailable && row.account_type !== "business" ? row.mood_level ?? null : null;
  const profileSlug = await profileAddress(query, row.id);
  const featureCapabilities = {
    enabledPlanningSections: normalizeEnabledPlanningSections(row.enabled_planning_sections),
    commercePreferences: readCommercePreferences(row.enabled_spheres),
    ...((notificationsConfigured || previewSubscriptionNotifications) && { notificationsEnabled: true }),
    ...(previewSubscriptionNotifications && { previewSubscriptionNotifications: true }),
    ...(friendMapAvailable && { friendMapLocationEnabled: true }),
  };
  const waitlistCapability = canViewTelegramWaitlist(row) ? { canViewTelegramWaitlist: true } : {};
  const hasCapabilities = Object.prototype.hasOwnProperty.call(row, "has_yandex");
  if (hasCapabilities) return { ...cleanUser(row), moodLevel, profileSlug, ...featureCapabilities, ...waitlistCapability };
  const capabilities = await query(
    `SELECT EXISTS(SELECT 1 FROM yandex_identities WHERE user_id=$1) AS has_yandex`,
    [row.id],
  );
  return { ...cleanUser({ ...row, ...capabilities.rows[0] }), moodLevel, profileSlug, ...featureCapabilities, ...waitlistCapability };
}

function mapList(row) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    privacy: row.privacy,
    occasionDate: row.occasion_date,
    color: row.color,
    shareToken: row.share_token,
    space: row.space,
    wishCount: Number(row.wish_count || 0),
  };
}

function mapEducationList(row) {
  return {
    id: row.id,
    section: row.section,
    title: row.title,
    description: row.description,
    sortOrder: Number(row.sort_order) || 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapEducationCourseGroups(rows = []) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.id)) {
      groups.set(row.id, {
        id: row.id,
        listId: row.list_id || null,
        title: row.title,
        courseIds: [],
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      });
    }
    if (row.course_id) groups.get(row.id).courseIds.push(row.course_id);
  }
  return [...groups.values()];
}

function mapEducationItemGroups(rows = []) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.id)) {
      groups.set(row.id, {
        id: row.id,
        listId: row.list_id || null,
        title: row.title,
        itemIds: [],
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      });
    }
    if (row.item_id) groups.get(row.id).itemIds.push(row.item_id);
  }
  return [...groups.values()];
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

async function optionalAuth(req, _res, next) {
  const token = req.cookies[sessionCookie];
  const mcpHashes = mcpHttp.internalSessionHashes(req);
  if (!token && !mcpHashes) return next();
  const result = await query(
    `SELECT u.*,
       (yi.yandex_user_id IS NOT NULL) AS has_yandex
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     LEFT JOIN yandex_identities yi ON yi.user_id=u.id
     WHERE s.token_hash = ANY($1::text[]) AND s.expires_at > $2`,
    [mcpHashes || [hashToken(token)], new Date()],
  );
  req.user = result.rows[0] || null;
  next();
}

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: "Сначала войдите в аккаунт" });
  next();
}

function requirePrivateSphereOwner(req, res, next) {
  const sphere = privateSphereFromRequest(req);
  if (!sphere || !isSphereEnabled(req.user, sphere)) {
    return res.status(403).json({ error: "Включите эту сферу в настройках профиля", code: "SPHERE_DISABLED" });
  }
  const requestedOwner = String(req.query.owner || "").trim().toLowerCase();
  if (requestedOwner && requestedOwner !== req.user.username) {
    return res.status(403).json({ error: "Раздел открыт только для чтения", code: "SPHERE_READ_ONLY" });
  }
  next();
}

function requireShareOwner(req, res, next) {
  const sphere = req.method === "GET" ? req.query.sphere : req.body?.sphere;
  if (sphere === "wishlist" && req.user?.account_type === "personal") {
    const owner = String(req.query.owner || "").trim().toLowerCase();
    if (owner && owner !== req.user.username) return res.status(403).json({ error: "Нельзя менять доступ другого владельца" });
    return next();
  }
  return requirePrivateSphereOwner(req, res, next);
}

function requireBusinessAccount(req, res, next) {
  if (req.user?.account_type !== "business") {
    return res.status(403).json({ error: "Раздел доступен только бизнес-аккаунтам", code: "BUSINESS_ACCOUNT_REQUIRED" });
  }
  next();
}

function shareUser(row, addresses) {
  return {
    id: row.id,
    memberNumber: formatMemberNumber(row.member_number),
    username: row.username,
    profileSlug: addresses?.get(row.id),
    name: row.name,
    avatarUrl: row.avatar_url,
    publicMood: profileMoodAvailable ? publicMood(row) : null,
    accountType: row.account_type || "personal",
    businessCategory: row.business_category ?? null,
    sellerSpace: row.seller_space ?? null,
  };
}

function incomingSphereShare(row, addresses) {
  return {
    ...canonicalSphereSection(row.sphere, row.section),
    createdAt: row.created_at,
    owner: shareUser(row, addresses),
  };
}

async function lockBusinessAccess(client, viewerId) {
  if (!isMemoryDatabase) {
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`sphere-access:${viewerId}`]);
  }
}

async function sphereShareOwner(viewer, requestedOwner, sphere, section) {
  if (!isSphereSection(sphere, section)) return { status: 404, error: "Раздел не найден" };
  ({ sphere, section } = sphereSectionStorageScope(sphere, section));
  const ownerUsername = String(requestedOwner || "").trim().toLowerCase();
  if (!ownerUsername || ownerUsername === viewer.username) {
    if (!isSphereEnabled(viewer, sphere)) return { status: 403, error: "Включите эту сферу в настройках профиля", code: "SPHERE_DISABLED" };
    return { owner: viewer, isOwner: true };
  }
  const resolved = await findProfileForAddress(query, ownerUsername);
  if (!resolved.rowCount) return { status: 404, error: "Владелец раздела не найден" };
  const owner = await query(
    `SELECT u.* FROM users u
     WHERE u.id=$1 AND $2=ANY(u.enabled_spheres)`,
    [resolved.rows[0].id, sphere],
  );
  if (!owner.rowCount) return { status: 404, error: "Владелец раздела не найден" };
  if (owner.rows[0].id === viewer.id) return { owner: owner.rows[0], isOwner: true };
  if (viewer.account_type !== "business") {
    return { status: 403, error: "Раздел доступен только бизнес-аккаунтам", code: "BUSINESS_ACCOUNT_REQUIRED" };
  }
  if (!canBusinessAccessSection(viewer, sphere, section)) {
    return { status: 403, error: "Это пространство недоступно для вашей категории бизнеса", code: "BUSINESS_CATEGORY_SCOPE" };
  }
  const permission = await query(
    `SELECT 1 FROM sphere_section_shares
     WHERE owner_user_id=$1 AND viewer_user_id=$2 AND sphere=$3 AND (section=$4 OR ($3='wishlist' AND section='wishlist'))`,
    [owner.rows[0].id, viewer.id, sphere, section],
  );
  if (!permission.rowCount) return { status: 403, error: "Владелец не открыл вам этот раздел", code: "SPHERE_SHARE_REQUIRED" };
  return { owner: owner.rows[0], isOwner: false };
}

function requireSphereReadAccess(sphere, sectionValue) {
  return asyncRoute(async (req, res, next) => {
    const section = typeof sectionValue === "function" ? sectionValue(req) : sectionValue;
    const access = await sphereShareOwner(req.user, req.query.owner, sphere, section);
    if (access.error) return res.status(access.status).json({ error: access.error, code: access.code });
    req.sphereViewer = req.user;
    req.sphereOwner = access.owner;
    req.user = access.owner;
    next();
  });
}

app.use("/api", asyncRoute(optionalAuth));

const csrfSafeMethods = new Set(["GET", "HEAD", "OPTIONS"]);

function requireTrustedSessionMutation(req, res, next) {
  if (csrfSafeMethods.has(req.method) || (!req.cookies[sessionCookie] && !req.cookies[savedSessionsCookie])) return next();

  const origin = req.get("origin");
  const fetchSite = (req.get("sec-fetch-site") || "").toLowerCase();
  if (origin) {
    let parsedOrigin;
    try {
      parsedOrigin = new URL(origin).origin;
    } catch {
      return res.status(403).json({ error: "Недоверенный источник запроса", code: "CSRF_ORIGIN_MISMATCH" });
    }
    const requestOrigin = `${req.protocol}://${req.get("host")}`;
    if (!isTrustedRequestOrigin({ origin: parsedOrigin, requestOrigin, configuredOrigins: trustedAppOrigins })) {
      return res.status(403).json({ error: "Недоверенный источник запроса", code: "CSRF_ORIGIN_MISMATCH" });
    }
    return next();
  }

  if (fetchSite && !(domainCookies ? ["same-origin", "none"] : ["same-origin", "same-site", "none"]).includes(fetchSite)) {
    return res.status(403).json({ error: "Недоверенный источник запроса", code: "CSRF_ORIGIN_MISMATCH" });
  }
  return next();
}

app.use("/api", requireTrustedSessionMutation);
app.use("/api", requireExpectedAccount);
mcpHttp.registerRoutes(app, { asyncRoute, requireAuth });

registerRollsRoutes(app, { requireAuth, query, transaction });
registerTonBalanceRoutes(app, { requireAuth });
registerTonContactCardRoutes(app, { requireAuth, rateLimit: contactCardRateLimit });
registerTonRollsRoutes(app, { requireAuth, query, transaction });
registerCdekRoutes(app, { requireAuth, query });
registerBusinessMarketplaceRoutes(app, { requireAuth, query, transaction });
registerPlaceListingRoutes(app, { requireAuth, query, transaction });
registerPersonalOfferRoutes(app, { requireAuth, query, transaction });
registerBrandOfferConsentRoutes(app, { requireAuth, asyncRoute, query, transaction });
registerNeedRewardsRoutes(app, { requireAuth, transaction });
registerPlanningRoutes(app, { requireAuth, query, transaction, asyncRoute });
registerPlanningCanvasRoutes(app, { requireAuth, query, asyncRoute, available: () => planningCanvasAvailable });
registerProfileMoodRoutes(app, { requireAuth, transaction, asyncRoute, available: () => profileMoodAvailable });
registerMessengerAssistantRoute(app, { requireAuth, asyncRoute, query, resolveCredential: resolveOpenRouterApiKey });
const notificationWorkerHealthy = registerNotificationRoutes(app, {
  requireAuth, asyncRoute, query, transaction, secret: notificationToken, deliveryConfig: notificationDelivery,
  previewSubscriptions: previewSubscriptionWorker,
});
registerFriendMapRoutes(app, {
  requireAuth, asyncRoute, query, transaction,
  available: () => friendMapAvailable,
  mapsApiKey: process.env.ROLLAPP_YANDEX_MAPS_API_KEY || "",
  notificationsEnabled: () => notificationsConfigured,
});
registerAssistantWishlistSortRoute(app, { requireAuth, asyncRoute, transaction });
registerMessengerRoutes(app, { requireAuth, query, transaction, asyncRoute });
registerNotesRoutes(app, { requireAuth, query, asyncRoute });
registerCalendarDeviceRoutes(app, { requireAuth, query, transaction, asyncRoute });
registerSubscriptionExchangeRates(app, { requireAuth, asyncRoute });
registerProfilePublicationRoutes(app, {
  requireAuth, query, transaction, asyncRoute,
  notifyBooking: notificationsConfigured
    ? (client, event) => queueBookingNotification(client, event, notificationDelivery)
    : async () => {},
  markBookingRequestRead: notificationsConfigured
    ? (client, userId, bookingId) => client.query(
      "UPDATE user_notifications SET read_at=COALESCE(read_at,statement_timestamp()) WHERE user_id=$1 AND kind='booking_request' AND source_id=$2",
      [userId, bookingId],
    )
    : async () => {},
});
registerYandexDiskNotesRoutes(app, { requireAuth, authRateLimit, query, transaction,
  syncAvailable: () => diskSyncAvailable, wakeSync: wakeDiskSync, cookieDomain: domainCookies?.domain,
});
registerYandexDiskSyncRoutes(app, { requireAuth, asyncRoute, query, transaction,
  available: () => diskSyncAvailable, wake: wakeDiskSync,
});

registerStoryRoutes(app, { requireAuth, query, asyncRoute });

async function createSession(req, res, userId) {
  const session = await createSessionRecord({ query: (text, params) => query(text, params) }, userId);
  await setAuthenticatedSession(req, res, session, userId);
}

async function createSessionRecord(client, userId) {
  const token = createSessionToken();
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  await client.query("INSERT INTO sessions (token_hash,user_id,expires_at) VALUES ($1,$2,$3)", [hashToken(token), userId, expiresAt]);
  return { token, expiresAt };
}

function sessionCookieOptions(path) {
  const telegramEnabled = getTelegramAuthConfig().enabled;
  const secure = isProduction && process.env.COOKIE_SECURE !== "false";
  return {
    httpOnly: true,
    sameSite: isProduction && telegramEnabled && secure ? "none" : "lax",
    secure,
    path,
  };
}

function addAccountRequested(req) {
  return req.query.add_account === "1";
}

function requireAddAccountSession(req, res, next) {
  if (addAccountRequested(req)) return requireAuth(req, res, next);
  next();
}

function yandexOauthCookieOptions(expires) {
  const options = {
    httpOnly: true,
    sameSite: "lax",
    secure: isProduction && process.env.COOKIE_SECURE !== "false",
    path: "/api/auth/yandex/callback",
  };
  if (expires) options.expires = expires;
  return options;
}

function yandexOauthCookieName(state) {
  return typeof state === "string" && /^[A-Za-z0-9_-]{43}$/.test(state)
    ? `${yandexOauthCookiePrefix}${state}`
    : "";
}

function clearYandexOauthCookie(res, state) {
  const name = yandexOauthCookieName(state);
  if (name) res.clearCookie(name, yandexOauthCookieOptions());
}

function yandexLoginRedirect(nextPath, errorCode, successCode, backup, addAccount = false) {
  const params = new URLSearchParams({ next: safeOauthReturnPath(nextPath) });
  if (addAccount) params.set("add_account", "1");
  if (errorCode) params.set("auth_error", errorCode);
  if (successCode) params.set("auth_success", successCode);
  if (backup) params.set("backup", backup);
  return localizedPageUrl(`/login?${params.toString()}`);
}

const inviteRequired = { error: "Регистрация доступна только по приглашению", code: "INVITE_REQUIRED" };
const invalidInvite = { error: "Приглашение недействительно, истекло или уже использовано", code: "INVITE_INVALID" };

const credentialsSchema = z.object({
  email: z.string().email().max(160).transform((value) => value.toLowerCase().trim()),
  password: z.string().min(8).max(128),
});
const passwordResetRequestSchema = z.object({
  email: z.string().trim().email().max(160).transform((value) => value.toLowerCase()),
}).strict();
const passwordResetConfirmSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  password: z.string().min(8).max(128),
}).strict();

const passwordResetRequestResponse = {
  ok: true,
  message: "Если аккаунт существует, мы отправили ссылку для восстановления",
};
const invalidPasswordResetResponse = {
  error: "Ссылка для восстановления недействительна или истекла",
  code: "PASSWORD_RESET_INVALID",
};

function boundedEnvironmentInteger(value, fallback, minimum, maximum) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(maximum, Math.max(minimum, parsed));
}

function getPasswordResetPolicy(env = process.env) {
  const testMinimum = env.NODE_ENV === "test" ? 0 : 30;
  return {
    ttlSeconds: boundedEnvironmentInteger(env.PASSWORD_RESET_TTL_SECONDS, 1_800, env.NODE_ENV === "test" ? 1 : 600, 86_400),
    cooldownSeconds: boundedEnvironmentInteger(env.PASSWORD_RESET_COOLDOWN_SECONDS, 60, testMinimum, 3_600),
    dailyLimit: boundedEnvironmentInteger(env.PASSWORD_RESET_DAILY_LIMIT, 5, 1, 100),
  };
}

function getPasswordResetOrigin(env = process.env) {
  const candidates = [env.PUBLIC_APP_URL, ...(String(env.APP_ORIGIN || "").split(","))];
  for (const candidate of candidates) {
    try {
      const parsed = new URL(String(candidate || "").trim());
      if (parsed.protocol === "https:" || (env.NODE_ENV !== "production" && parsed.protocol === "http:")) {
        return parsed.origin;
      }
    } catch {
      // Try the next explicitly configured application origin.
    }
  }
  return "";
}

function buildPasswordResetUrl(origin, token) {
  return new URL(localizedPageUrl(`/reset-password#token=${token}`), origin).href;
}

async function createPasswordResetRequest(email) {
  const policy = getPasswordResetPolicy();
  const now = new Date();
  const requestId = randomUUID();
  const token = createSessionToken();

  return transaction(async (client) => {
    const found = await client.query("SELECT id,email FROM users WHERE email=$1 FOR UPDATE", [email]);
    const user = found.rows[0];
    if (!user) return null;

    if (policy.cooldownSeconds > 0) {
      const cooldownCutoff = new Date(now.getTime() - policy.cooldownSeconds * 1_000);
      const recent = await client.query(
        `SELECT 1 FROM password_reset_tokens
         WHERE user_id=$1 AND delivery_status IN ('pending','sent') AND created_at>$2 LIMIT 1`,
        [user.id, cooldownCutoff],
      );
      if (recent.rowCount) return null;
    }

    const dailyCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1_000);
    const daily = await client.query(
      `SELECT COUNT(*) AS count FROM password_reset_tokens
       WHERE user_id=$1 AND created_at>$2
         AND (delivery_status='sent' OR (delivery_status='pending' AND expires_at>$3))`,
      [user.id, dailyCutoff, now],
    );
    if (Number(daily.rows[0]?.count || 0) >= policy.dailyLimit) return null;

    const expiresAt = new Date(now.getTime() + policy.ttlSeconds * 1_000);
    const inserted = await client.query(
      `INSERT INTO password_reset_tokens
        (id,token_hash,user_id,expires_at,delivery_status,created_at)
       VALUES ($1,$2,$3,$4,'pending',$5)
       RETURNING created_at`,
      [requestId, hashToken(token), user.id, expiresAt, now],
    );
    return {
      requestId,
      token,
      email: user.email,
      userId: user.id,
      createdAt: inserted.rows[0]?.created_at || now,
    };
  });
}

async function deliverPasswordResetRequest(request, origin) {
  const resetUrl = buildPasswordResetUrl(origin, request.token);
  try {
    const delivered = await sendPasswordResetEmail({
      to: request.email,
      resetUrl,
      requestId: request.requestId,
    });
    const deliveredAt = new Date();
    await transaction(async (client) => {
      await client.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [request.userId]);
      const marked = await client.query(
        `UPDATE password_reset_tokens
         SET delivery_status='sent',provider_message_id=$1
         WHERE id=$2 AND delivery_status='pending' AND consumed_at IS NULL
         RETURNING user_id,created_at`,
        [delivered?.providerMessageId || null, request.requestId],
      );
      if (!marked.rowCount) return;
      const createdAt = marked.rows[0].created_at || request.createdAt;
      await client.query(
        `UPDATE password_reset_tokens SET consumed_at=$1
         WHERE user_id=$2 AND id<>$3 AND consumed_at IS NULL
           AND (created_at<$4 OR (created_at=$4 AND id<$3))`,
        [deliveredAt, request.userId, request.requestId, createdAt],
      );
    });
  } catch (error) {
    await query(
      `UPDATE password_reset_tokens
       SET delivery_status='failed',consumed_at=COALESCE(consumed_at,$1)
       WHERE id=$2 AND delivery_status='pending'`,
      [new Date(), request.requestId],
    ).catch((databaseError) => {
      console.error(`[password-reset] Could not record failure for request ${request.requestId}: ${databaseError.message}`);
    });
    console.error(`[password-reset] Email delivery failed for request ${request.requestId}: ${error.message}`);
  }
}

async function processPasswordResetRequest(email, origin) {
  try {
    await cleanupExpiredAuthData();
    const request = await createPasswordResetRequest(email);
    if (request) await deliverPasswordResetRequest(request, origin);
  } catch (error) {
    console.error(`[password-reset] Could not process reset request: ${error.message}`);
  }
}

class PhoneRequestLimitError extends Error {
  constructor(retryAfterSeconds) {
    super("Phone OTP request limit exceeded");
    this.name = "PhoneRequestLimitError";
    this.retryAfterSeconds = Math.max(1, Math.ceil(retryAfterSeconds));
  }
}

function phoneAuthRuntimeConfig() {
  const sms = getSmsConfig();
  let secret = "";
  try {
    secret = requirePhoneAuthSecret();
  } catch {
    // The public config reports the feature as disabled until a strong secret exists.
  }
  return {
    ...sms,
    enabled: sms.enabled && Boolean(secret),
    policy: getPhoneAuthPolicy(),
    secret,
  };
}

function publicPhoneAuthConfig() {
  const runtime = phoneAuthRuntimeConfig();
  return {
    enabled: runtime.enabled,
    testMode: runtime.testMode,
    country: "RU",
    codeLength: PHONE_OTP_CODE_LENGTH,
    expiresInSeconds: runtime.policy.ttlSeconds,
    resendAfterSeconds: runtime.policy.resendSeconds,
  };
}

function parseTelegramRequest(body) {
  const parsed = telegramInitDataSchema.safeParse(body);
  if (!parsed.success) throw new TelegramInitDataError("Откройте Rollapp из Telegram ещё раз");
  const config = getTelegramAuthConfig();
  return {
    config,
    identity: validateTelegramInitData(parsed.data.initData, {
      botToken: config.token,
      maxAgeSeconds: config.maxAgeSeconds,
    }),
  };
}

function respondTelegramAuthError(res, error) {
  if (!(error instanceof TelegramInitDataError)) throw error;
  const unavailable = error.code === "TELEGRAM_AUTH_UNAVAILABLE";
  return res.status(unavailable ? 503 : 401).json({ error: error.message, code: error.code });
}

function publicTelegramUser(user) {
  return {
    name: user.name,
    username: user.username,
    photoUrl: user.photoUrl,
  };
}

async function saveTelegramIdentity(client, telegramUser, userId) {
  const current = await client.query(
    `SELECT telegram_user_id,user_id FROM telegram_identities
     WHERE telegram_user_id=$1 OR user_id=$2`,
    [telegramUser.id, userId],
  );
  if (current.rows.some((row) => row.telegram_user_id !== telegramUser.id || row.user_id !== userId)) {
    return { kind: "conflict" };
  }
  if (current.rowCount) {
    await client.query(
      `UPDATE telegram_identities
       SET username=$1,first_name=$2,last_name=$3,photo_url=$4,language_code=$5,last_seen_at=$6
       WHERE telegram_user_id=$7 AND user_id=$8`,
      [
        telegramUser.username,
        telegramUser.firstName,
        telegramUser.lastName,
        telegramUser.photoUrl,
        telegramUser.languageCode,
        new Date(),
        telegramUser.id,
        userId,
      ],
    );
    return { kind: "success" };
  }
  await client.query(
    `INSERT INTO telegram_identities
      (telegram_user_id,user_id,username,first_name,last_name,photo_url,language_code)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [
      telegramUser.id,
      userId,
      telegramUser.username,
      telegramUser.firstName,
      telegramUser.lastName,
      telegramUser.photoUrl,
      telegramUser.languageCode,
    ],
  );
  return { kind: "success" };
}

async function saveYandexIdentity(client, yandexUser, userId) {
  const current = await client.query(
    `SELECT yandex_user_id,user_id FROM yandex_identities
     WHERE yandex_user_id=$1 OR user_id=$2`,
    [yandexUser.id, userId],
  );
  if (current.rows.some((row) => row.yandex_user_id !== yandexUser.id || row.user_id !== userId)) {
    return { kind: "conflict" };
  }
  const values = [
    yandexUser.login,
    yandexUser.email,
    yandexUser.name,
    yandexUser.firstName,
    yandexUser.lastName,
    yandexUser.avatarUrl,
  ];
  if (current.rowCount) {
    await client.query(
      `UPDATE yandex_identities
       SET login=$1,default_email=$2,display_name=$3,first_name=$4,last_name=$5,
           avatar_url=$6,last_seen_at=$7
       WHERE yandex_user_id=$8 AND user_id=$9`,
      [...values, new Date(), yandexUser.id, userId],
    );
    return { kind: "success" };
  }
  await client.query(
    `INSERT INTO yandex_identities
      (yandex_user_id,user_id,login,default_email,display_name,first_name,last_name,avatar_url)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [yandexUser.id, userId, ...values],
  );
  return { kind: "success" };
}

async function lockYandexMutation(client, yandexUser, attempt) {
  if (isMemoryDatabase) return;
  const keys = [
    `yandex-id:${yandexUser.id}`,
    `yandex-email:${yandexUser.email}`,
    `yandex-username:${slugify(yandexUser.name || yandexUser.login)}`,
    attempt.user_id ? `yandex-user:${attempt.user_id}` : "",
  ].filter(Boolean).sort();
  for (const key of keys) {
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [key]);
  }
}

async function insertYandexUser(client, yandexUser, userId, unusablePasswordHash, account) {
  const base = slugify(yandexUser.name || yandexUser.login);
  const candidates = [
    ...profileUsernameCandidates(base),
    ...Array.from({ length: 5 }, () => `${base.slice(0, 25)}-${randomBytes(3).toString("hex")}`),
  ];
  for (const username of candidates) {
    if ((await findProfileByUsername(client, username)).rowCount) continue;
    const created = await client.query(
      `INSERT INTO users (id,email,username,name,password_hash,avatar_url,account_type,business_category,seller_space,enabled_planning_sections)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,ARRAY[]::TEXT[])
       ON CONFLICT DO NOTHING
       RETURNING *`,
      [userId, yandexUser.email, username, yandexUser.name, unusablePasswordHash, yandexUser.avatarUrl,
        account.accountType, account.businessCategory ?? null, account.sellerSpace ?? null],
    );
    if (created.rowCount) {
      await saveProfileAddress(client, created.rows[0]);
      return { kind: "success", user: created.rows[0] };
    }
    const existingEmail = await client.query("SELECT id FROM users WHERE email=$1", [yandexUser.email]);
    if (existingEmail.rowCount) return { kind: "link-required" };
  }
  throw new YandexAuthError("Не удалось создать профиль Rollapp", "YANDEX_ACCOUNT_CONFLICT", 409);
}

async function resolveYandexLogin(yandexUser, attempt, currentUser, account) {
  if (attempt.purpose === "link" && (!currentUser || currentUser.id !== attempt.user_id)) {
    return { kind: "link-session-missing" };
  }

  const result = await withMutationLock(`yandex-auth:${yandexUser.id}`, () => transaction(async (client) => {
    await lockYandexMutation(client, yandexUser, attempt);
    let invite;
    if (attempt.purpose === "invite") {
      if (!account || !attempt.invite_token_hash) return { kind: "invite-required" };
      await lockMembership(client, isMemoryDatabase);
      invite = await readRegistrationInvite(client, attempt.invite_token_hash);
      if (invite.kind !== "success") return invite;
    }
    const knownIdentity = await client.query(
      "SELECT user_id FROM yandex_identities WHERE yandex_user_id=$1",
      [yandexUser.id],
    );
    if (knownIdentity.rowCount) {
      const userId = knownIdentity.rows[0].user_id;
      if (attempt.purpose === "link" && userId !== attempt.user_id) return { kind: "identity-conflict" };
      const user = await client.query("SELECT * FROM users WHERE id=$1 FOR UPDATE", [userId]);
      if (!user.rowCount) return { kind: "identity-conflict" };
      const saved = await saveYandexIdentity(client, yandexUser, userId);
      if (saved.kind !== "success") return { kind: "identity-conflict" };
      const session = await createSessionRecord(client, userId);
      return { kind: "success", user: user.rows[0], session };
    }

    if (attempt.purpose === "link") {
      const user = await client.query("SELECT * FROM users WHERE id=$1 FOR UPDATE", [attempt.user_id]);
      if (!user.rowCount) return { kind: "link-session-missing" };
      const saved = await saveYandexIdentity(client, yandexUser, attempt.user_id);
      if (saved.kind !== "success") return { kind: "identity-conflict" };
      const session = await createSessionRecord(client, attempt.user_id);
      return { kind: "success", user: user.rows[0], session };
    }

    const existingEmail = await client.query("SELECT id FROM users WHERE email=$1 FOR UPDATE", [yandexUser.email]);
    if (existingEmail.rowCount) return { kind: "link-required" };
    if (attempt.purpose === "add") return { kind: "account-not-found" };

    if (!invite) return { kind: "invite-required" };
    if (!await canRegisterInvitedAccount(client, account.accountType)) return { kind: "limit-reached" };

    await lockProfileUsernames(client, isMemoryDatabase);
    const userId = randomUUID();
    const unusablePasswordHash = `oauth-only:${randomBytes(32).toString("base64url")}`;
    const created = await insertYandexUser(client, yandexUser, userId, unusablePasswordHash, account);
    if (created.kind === "link-required") return created;
    await client.query("UPDATE account_invites SET consumed_by=$1,consumed_at=clock_timestamp() WHERE id=$2", [userId, invite.id]);
    await client.query(
      `INSERT INTO wishlists (id,user_id,title,description,privacy,color,share_token)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [randomUUID(), userId, "Мои желания", "Всё, чему я буду рад", "public", "coral", randomBytes(10).toString("base64url")],
    );
    await addDefaultFriend(client, userId);
    await ensureRollWallet(client, userId);
    await enrollWishRewards(client, userId);
    await saveYandexIdentity(client, yandexUser, userId);
    const session = await createSessionRecord(client, userId);
    return { kind: "success", user: created.user, session, created: true };
  }));
  if (result.created) invalidateProfileDirectory(query);
  return result;
}

function phoneAuthUnavailable(res) {
  return res.status(503).json({ error: "Вход по телефону временно недоступен" });
}

function phoneRequestLimited(res, retryAfterSeconds) {
  const retry = Math.max(1, Math.ceil(retryAfterSeconds));
  res.set("Retry-After", String(retry));
  return res.status(429).json({
    error: "Слишком много запросов кода. Попробуйте позже",
    retryAfterSeconds: retry,
  });
}

async function enforcePhoneRequestLimits(client, {
  phoneHash,
  ipHash,
  purpose,
  now,
  policy,
}) {
  const resendCutoff = new Date(now.getTime() - policy.resendSeconds * 1_000);
  const latest = await client.query(
    `SELECT created_at FROM phone_auth_challenges
     WHERE phone_hash=$1 AND purpose=$2 AND created_at>$3
     ORDER BY created_at DESC LIMIT 1`,
    [phoneHash, purpose, resendCutoff],
  );
  if (latest.rowCount) {
    const elapsedMs = now.getTime() - new Date(latest.rows[0].created_at).getTime();
    throw new PhoneRequestLimitError(policy.resendSeconds - elapsedMs / 1_000);
  }

  const rateCutoff = new Date(now.getTime() - policy.rateWindowSeconds * 1_000);
  const phoneRequests = await client.query(
    "SELECT COUNT(*) AS count FROM phone_auth_challenges WHERE phone_hash=$1 AND created_at>$2",
    [phoneHash, rateCutoff],
  );
  if (Number(phoneRequests.rows[0]?.count || 0) >= policy.phoneRequestLimit) {
    throw new PhoneRequestLimitError(policy.rateWindowSeconds);
  }

  const ipRequests = await client.query(
    "SELECT COUNT(*) AS count FROM phone_auth_challenges WHERE request_ip_hash=$1 AND created_at>$2",
    [ipHash, rateCutoff],
  );
  if (Number(ipRequests.rows[0]?.count || 0) >= policy.ipRequestLimit) {
    throw new PhoneRequestLimitError(policy.rateWindowSeconds);
  }

  const dailyCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1_000);
  const deliveries = await client.query(
    `SELECT COUNT(*) AS count FROM phone_auth_challenges
     WHERE delivery_status<>'suppressed' AND created_at>$1`,
    [dailyCutoff],
  );
  if (Number(deliveries.rows[0]?.count || 0) >= policy.globalDailyLimit) {
    throw new PhoneRequestLimitError(60 * 60);
  }
}

let lastPhoneAuthCleanupAt = 0;
async function cleanupExpiredAuthData() {
  const now = Date.now();
  if (now - lastPhoneAuthCleanupAt < 60 * 60 * 1_000) return;
  const challengeCutoff = new Date(now - 24 * 60 * 60 * 1_000);
  await Promise.all([
    query("DELETE FROM phone_auth_challenges WHERE created_at<$1", [challengeCutoff]),
    query("DELETE FROM password_reset_tokens WHERE created_at<$1", [challengeCutoff]),
    query("DELETE FROM yandex_oauth_attempts WHERE expires_at<$1", [new Date(now)]),
    query("DELETE FROM sessions WHERE expires_at<$1", [new Date(now)]),
  ]);
  lastPhoneAuthCleanupAt = now;
}

async function startPhoneChallenge(req, res, { purpose, userId = null }) {
  const parsed = phoneRequestSchema.safeParse(req.body);
  const phone = parsed.success ? normalizeRussianPhone(parsed.data.phone) : null;
  if (!phone) return res.status(400).json({ error: "Введите российский мобильный номер" });

  const runtime = phoneAuthRuntimeConfig();
  if (!runtime.enabled) return phoneAuthUnavailable(res);

  await cleanupExpiredAuthData();
  const now = new Date();
  const challengeId = randomUUID();
  const code = createOtpCode();
  const phoneHash = digestPhone(runtime.secret, phone);
  const ipHash = digestIp(runtime.secret, req.ip || req.socket.remoteAddress || "unknown");
  const last4 = phoneLast4(phone);

  let challenge;
  try {
    challenge = await withMutationLock("phone-otp-request", async () => transaction(async (client) => {
      let targetUserId = userId;
      if (purpose === "login") {
        const owner = await client.query(
          "SELECT id FROM users WHERE phone_hash=$1 AND phone_verified_at IS NOT NULL",
          [phoneHash],
        );
        targetUserId = owner.rows[0]?.id || null;
      }
      await enforcePhoneRequestLimits(client, {
        phoneHash,
        ipHash,
        purpose,
        now,
        policy: runtime.policy,
      });
      await client.query(
        `UPDATE phone_auth_challenges SET consumed_at=$1
         WHERE phone_hash=$2 AND purpose=$3 AND consumed_at IS NULL`,
        [now, phoneHash, purpose],
      );
      const expiresAt = new Date(now.getTime() + runtime.policy.ttlSeconds * 1_000);
      const shouldDeliver = Boolean(targetUserId);
      await client.query(
        `INSERT INTO phone_auth_challenges
          (id,phone_hash,phone_last4,purpose,user_id,code_hash,request_ip_hash,max_attempts,expires_at,delivery_status,created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          challengeId,
          phoneHash,
          last4,
          purpose,
          targetUserId,
          digestOtp(runtime.secret, challengeId, code),
          ipHash,
          runtime.policy.maxAttempts,
          expiresAt,
          shouldDeliver ? "pending" : "suppressed",
          now,
        ],
      );
      return { shouldDeliver };
    }));
  } catch (error) {
    if (error instanceof PhoneRequestLimitError) {
      return phoneRequestLimited(res, error.retryAfterSeconds);
    }
    throw error;
  }

  if (challenge.shouldDeliver) {
    try {
      const delivered = await sendSms({ phone, code });
      await query(
        "UPDATE phone_auth_challenges SET delivery_status='sent',provider_message_id=$1 WHERE id=$2",
        [delivered.providerMessageId || null, challengeId],
      );
    } catch (error) {
      await query("UPDATE phone_auth_challenges SET delivery_status='failed' WHERE id=$1", [challengeId]);
      console.error(`[phone-auth] SMS delivery failed for challenge ${challengeId}: ${error.message}`);
    }
  } else if (!runtime.testMode) {
    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  const response = {
    challengeId,
    phoneMasked: maskPhone(last4),
    expiresInSeconds: runtime.policy.ttlSeconds,
    resendAfterSeconds: runtime.policy.resendSeconds,
  };
  if (runtime.testMode) response.testCode = code;
  return res.status(202).json(response);
}

const invalidPhoneCodeResponse = { error: "Неверный или истёкший код" };

async function verifyPhoneChallenge(req, res, { purpose, userId = null }) {
  const parsed = phoneVerifySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(invalidPhoneCodeResponse);
  const runtime = phoneAuthRuntimeConfig();
  if (!runtime.enabled) return phoneAuthUnavailable(res);

  const result = await withMutationLock(`phone-otp-verify:${parsed.data.challengeId}`, async () => transaction(async (client) => {
    const found = await client.query(
      "SELECT * FROM phone_auth_challenges WHERE id=$1 AND purpose=$2 FOR UPDATE",
      [parsed.data.challengeId, purpose],
    );
    const challenge = found.rows[0];
    if (!challenge) return { kind: "invalid" };
    if (purpose === "link" && challenge.user_id !== userId) return { kind: "invalid" };

    const now = new Date();
    const attempts = Number(challenge.attempt_count || 0);
    const maxAttempts = Number(challenge.max_attempts || runtime.policy.maxAttempts);
    if (challenge.consumed_at || attempts >= maxAttempts || new Date(challenge.expires_at) <= now) {
      if (!challenge.consumed_at) {
        await client.query("UPDATE phone_auth_challenges SET consumed_at=$1 WHERE id=$2", [now, challenge.id]);
      }
      return { kind: "invalid" };
    }

    if (!verifyOtpDigest(runtime.secret, challenge.id, parsed.data.code, challenge.code_hash)) {
      const nextAttempts = attempts + 1;
      await client.query(
        `UPDATE phone_auth_challenges
         SET attempt_count=$1,consumed_at=CASE WHEN $1>=max_attempts THEN $2 ELSE consumed_at END
         WHERE id=$3`,
        [nextAttempts, now, challenge.id],
      );
      return { kind: "invalid" };
    }

    if (purpose === "login") {
      const user = challenge.user_id
        ? await client.query(
          `SELECT * FROM users
           WHERE id=$1 AND phone_hash=$2 AND phone_verified_at IS NOT NULL`,
          [challenge.user_id, challenge.phone_hash],
        )
        : { rows: [] };
      await client.query("UPDATE phone_auth_challenges SET consumed_at=$1 WHERE id=$2", [now, challenge.id]);
      if (!user.rows[0]) return { kind: "invalid" };
      const session = await createSessionRecord(client, user.rows[0].id);
      return { kind: "success", user: user.rows[0], session };
    }

    const claimed = await client.query(
      "SELECT id FROM users WHERE phone_hash=$1 AND id<>$2 LIMIT 1",
      [challenge.phone_hash, userId],
    );
    await client.query("UPDATE phone_auth_challenges SET consumed_at=$1 WHERE id=$2", [now, challenge.id]);
    if (claimed.rowCount) return { kind: "conflict" };
    const updated = await client.query(
      `UPDATE users
       SET phone_hash=$1,phone_last4=$2,phone_verified_at=$3
       WHERE id=$4 RETURNING *`,
      [challenge.phone_hash, challenge.phone_last4, now, userId],
    );
    if (!updated.rows[0]) return { kind: "invalid" };
    return { kind: "success", user: updated.rows[0] };
  }));

  if (result.kind === "conflict") {
    return res.status(409).json({ error: "Этот номер уже привязан к другому аккаунту" });
  }
  if (result.kind !== "success") return res.status(401).json(invalidPhoneCodeResponse);
  const user = await cleanAuthenticatedUser(result.user);
  if (result.session) {
    await setAuthenticatedSession(req, res, result.session, result.user.id, { addAccount: addAccountRequested(req) });
  }
  return res.json({ user });
}

// Keep the previous sign-in methods available for an explicit rollback.
const legacySignInEnabled = process.env.ROLLAPP_LEGACY_SIGN_IN === "true";

function requireLegacySignIn(_req, res, next) {
  if (legacySignInEnabled) return next();
  res.set("Cache-Control", "no-store");
  return res.status(403).json({
    error: "Вход в Rollapp доступен только через Яндекс ID",
    code: "YANDEX_SIGN_IN_REQUIRED",
  });
}

app.get("/api/auth/phone/config", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(legacySignInEnabled ? publicPhoneAuthConfig() : { enabled: false });
});

app.post("/api/auth/phone/request", requireLegacySignIn, requireAddAccountSession, asyncRoute(async (req, res) => {
  await startPhoneChallenge(req, res, { purpose: "login" });
}));

app.post("/api/auth/phone/verify", requireLegacySignIn, requireAddAccountSession, asyncRoute(async (req, res) => {
  await verifyPhoneChallenge(req, res, { purpose: "login" });
}));

app.get("/api/auth/yandex/config", (_req, res) => {
  res.set("Cache-Control", "no-store");
  const config = getYandexAuthConfig();
  res.json({ enabled: config.enabled, legacySignInEnabled,
    diskAutoConnect: config.enabled && config.diskAutoConnect && diskSyncAvailable && getYandexDiskConfig().enabled,
    diskBackupEnabled: !diskSyncAvailable && config.enabled && config.diskBackupEnabled && !isMemoryDatabase,
    ...(diskSyncAvailable && { diskSyncEnabled: true }),
    ...(!diskSyncAvailable && profileDiskEnabled() && getYandexDiskConfig().enabled && !isMemoryDatabase && { diskProfileEnabled: true }),
  });
});

app.get("/api/me/yandex-backup/:id", requireAuth, (req, res) => {
  res.set("Cache-Control", "no-store");
  const status = yandexBackupJobs.get(req.params.id, req.user.id);
  if (!status) return res.status(404).json({ error: "Статус резервной копии недоступен" });
  return res.json(status);
});

const startYandexLogin = asyncRoute(async (req, res) => {
  res.set("Cache-Control", "no-store");
  const config = getYandexAuthConfig();
  if (!config.enabled) {
    return res.status(503).json({ error: "Вход через Яндекс ID не настроен", code: "YANDEX_AUTH_UNAVAILABLE" });
  }
  const signingUp = req.method === "POST";
  const inviteToken = signingUp && isAccountInviteToken(req.body?.invite) ? req.body.invite : "";
  const wantsLink = !signingUp && req.query.link === "1";
  let account;
  let invite;
  if (signingUp) {
    if (!inviteToken) return res.status(403).json(inviteRequired);
    const parsedAccount = registrationAccountSchema.safeParse(req.body);
    if (!parsedAccount.success) return res.status(400).json({ error: parsedAccount.error.issues[0].message });
    account = parsedAccount.data;
    invite = await findActiveAccountInvite(query, inviteToken);
    if (!invite) return res.status(403).json(invalidInvite);
  }
  const nextPath = signingUp ? yandexRegistrationReturnPath(req.body.next) : safeOauthReturnPath(req.query.next);
  const wantsAdd = !signingUp && !wantsLink && addAccountRequested(req);
  if ((wantsLink || wantsAdd) && !req.user) {
    return res.redirect(303, yandexLoginRedirect(nextPath, "YANDEX_LINK_LOGIN_REQUIRED"));
  }
  await cleanupExpiredAuthData();
  const diskConfig = getYandexDiskConfig();
  const diskAutoConnect = config.diskAutoConnect && diskSyncAvailable && diskConfig.enabled
    && diskConfig.clientId === config.clientId;
  const authorization = createYandexAuthorization({
    ...config,
    diskAutoConnect,
    diskBackupEnabled: !diskSyncAvailable && config.diskBackupEnabled && !isMemoryDatabase,
  }, {
    nextPath,
    signingUp,
    linkUserId: wantsLink ? req.user.id : null,
    addUserId: wantsAdd ? req.user.id : null,
  });
  await query(
    `INSERT INTO yandex_oauth_attempts
      (state_hash,code_verifier,next_path,purpose,user_id,expires_at,invite_token_hash)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [
      authorization.attempt.stateHash,
      authorization.attempt.verifier,
      authorization.attempt.nextPath,
      authorization.attempt.purpose,
      authorization.attempt.userId,
      authorization.expiresAt,
      invite?.token_hash ?? null,
    ],
  );
  res.cookie(
    yandexOauthCookieName(authorization.state),
    account
      ? [authorization.cookieValue, inviteToken, account.accountType, account.businessCategory, account.sellerSpace].join("~")
      : authorization.cookieValue,
    yandexOauthCookieOptions(authorization.expiresAt),
  );
  if (signingUp) return res.json({ authorizationUrl: authorization.authorizationUrl });
  return res.redirect(302, authorization.authorizationUrl);
});
app.get("/api/auth/yandex/start", authRateLimit, startYandexLogin);
app.post("/api/auth/yandex/start", authRateLimit, startYandexLogin);

app.get("/api/auth/yandex/callback", asyncRoute(async (req, res) => {
  res.set("Cache-Control", "no-store");
  const config = getYandexAuthConfig();
  const returnedState = typeof req.query.state === "string" ? req.query.state : "";
  const cookieName = yandexOauthCookieName(returnedState);
  const cookieValue = cookieName ? req.cookies[cookieName] : undefined;
  const [cookieState, cookieInvite, accountType, businessCategory, sellerSpace] =
    typeof cookieValue === "string" ? cookieValue.split("~") : [];
  clearYandexOauthCookie(res, returnedState);
  if (!config.enabled) return res.redirect(303, yandexLoginRedirect("", "YANDEX_AUTH_UNAVAILABLE"));

  let stateHash;
  try {
    stateHash = readYandexAuthorization(cookieState, returnedState);
  } catch {
    return res.redirect(303, yandexLoginRedirect("", "YANDEX_STATE_INVALID"));
  }
  const consumed = await query(
    `DELETE FROM yandex_oauth_attempts
     WHERE state_hash=$1 AND expires_at>$2 AND purpose IN ('login', 'link', 'link-backup', 'add', 'invite')
     RETURNING code_verifier,next_path,purpose,user_id,invite_token_hash`,
    [stateHash, new Date()],
  );
  const attempt = consumed.rows[0];
  if (!attempt) return res.redirect(303, yandexLoginRedirect("", "YANDEX_STATE_INVALID"));
  const inviteToken = attempt.purpose === "invite" ? cookieInvite : "";
  const addingAccount = attempt.purpose === "add";
  const account = attempt.purpose === "invite"
    ? registrationAccountSchema.safeParse({ accountType, businessCategory: businessCategory || null, sellerSpace: sellerSpace || null })
    : null;
  const nextPath = account ? yandexRegistrationReturnPath(attempt.next_path) : safeOauthReturnPath(attempt.next_path);

  const authErrorRedirect = (code) => {
    if (!isAccountInviteToken(inviteToken)) return yandexLoginRedirect(nextPath, code, "", undefined, addingAccount);
    const params = new URLSearchParams({ next: nextPath, auth_error: code });
    return localizedPageUrl(`/register?${params}#invite=${inviteToken}`);
  };
  const loginError = (code) => res.redirect(303, authErrorRedirect(code));
  if (addingAccount && req.user?.id !== attempt.user_id) return loginError("YANDEX_ADD_SESSION_CHANGED");
  if (typeof req.query.error === "string") {
    const errorCode = req.query.error === "access_denied" ? "YANDEX_CANCELLED" : "YANDEX_PROVIDER_ERROR";
    return res.redirect(303, authErrorRedirect(errorCode));
  }
  if (account && !account.success) return res.redirect(303, authErrorRedirect("YANDEX_STATE_INVALID"));
  const code = typeof req.query.code === "string" ? req.query.code : "";
  try {
    const diskConfig = getYandexDiskConfig();
    const diskAutoConnect = config.diskAutoConnect && diskSyncAvailable && diskConfig.enabled
      && diskConfig.clientId === config.clientId;
    const diskTokens = diskAutoConnect
      ? await createYandexDiskClient(diskConfig).exchange(code, attempt.code_verifier)
      : null;
    const accessToken = diskTokens?.accessToken
      || await exchangeYandexCode(config, { code, verifier: attempt.code_verifier });
    const yandexUser = await fetchYandexProfile(config, accessToken);
    const wantsBackup = attempt.purpose === "link-backup";
    const purpose = wantsBackup ? "link" : attempt.purpose;
    const result = await resolveYandexLogin(yandexUser, { ...attempt, purpose }, req.user, account?.data);
    if (result.kind === "invite-required") return loginError("INVITE_REQUIRED");
    if (result.kind === "invite-invalid") {
      return loginError("INVITE_INVALID");
    }
    if (result.kind === "link-required") {
      return loginError(addingAccount ? "YANDEX_ADD_USE_CREDENTIALS" : "YANDEX_LINK_REQUIRED");
    }
    if (result.kind === "limit-reached") {
      return res.redirect(303, authErrorRedirect("YANDEX_LIMIT_REACHED"));
    }
    if (result.kind === "account-not-found") return loginError("YANDEX_ADD_ACCOUNT_NOT_FOUND");
    if (result.kind === "identity-conflict") {
      return loginError("YANDEX_IDENTITY_CONFLICT");
    }
    if (result.kind === "link-session-missing") {
      return res.redirect(303, yandexLoginRedirect(nextPath, "YANDEX_LINK_LOGIN_REQUIRED"));
    }
    if (diskTokens) {
      await transaction((client) => connectYandexDiskOnLogin(client, {
        userId: result.user.id,
        config: diskConfig,
        tokens: diskTokens,
      }));
      wakeDiskSync();
    }
    await setAuthenticatedSession(req, res, result.session, result.user.id, { addAccount: addingAccount });
    if (purpose === "link") {
      let backup;
      if (wantsBackup && !diskSyncAvailable && config.diskBackupEnabled && !isMemoryDatabase) {
        const job = yandexBackupJobs.start({ userId: result.user.id, accessToken });
        if (job.task) trackBackgroundTask(job.task);
        backup = job.id || "busy";
      }
      return res.redirect(303, yandexLoginRedirect(nextPath, "", "YANDEX_LINKED", backup));
    }
    return res.redirect(303, spherePageUrl(addingAccount ? "/app/wishes" : nextPath));
  } catch (error) {
    const publicCode = error instanceof YandexAuthError
      ? {
        YANDEX_EMAIL_REQUIRED: "YANDEX_EMAIL_REQUIRED",
        YANDEX_STATE_INVALID: "YANDEX_STATE_INVALID",
      }[error.code] || "YANDEX_PROVIDER_ERROR"
      : "YANDEX_PROVIDER_ERROR";
    console.error(`[yandex-auth] Callback failed: ${error?.code || error?.message || "unknown error"}`);
    return res.redirect(303, authErrorRedirect(publicCode));
  }
}));

app.get("/api/auth/telegram/config", (_req, res) => {
  const config = getTelegramAuthConfig();
  res.set("Cache-Control", "no-store");
  res.json({
    enabled: legacySignInEnabled && config.enabled,
    botUsername: config.botUsername,
    botUrl: config.botUsername ? `https://t.me/${config.botUsername}` : null,
  });
});

app.post("/api/auth/telegram", requireLegacySignIn, authRateLimit, asyncRoute(async (req, res) => {
  let identity;
  try {
    ({ identity } = parseTelegramRequest(req.body));
  } catch (error) {
    return respondTelegramAuthError(res, error);
  }

  const result = await transaction(async (client) => {
    const user = await client.query(
      `SELECT u.* FROM telegram_identities ti
       JOIN users u ON u.id=ti.user_id
       WHERE ti.telegram_user_id=$1`,
      [identity.user.id],
    );
    if (!user.rowCount) return { kind: "unlinked" };
    await saveTelegramIdentity(client, identity.user, user.rows[0].id);
    const session = await createSessionRecord(client, user.rows[0].id);
    return { kind: "success", user: user.rows[0], session };
  });

  if (result.kind === "unlinked") {
    return res.status(409).json({
      error: "Привяжите Telegram к существующему аккаунту Rollapp",
      code: "TELEGRAM_LINK_REQUIRED",
      telegram: publicTelegramUser(identity.user),
    });
  }
  await setAuthenticatedSession(req, res, result.session, result.user.id);
  return res.json({ user: await cleanAuthenticatedUser(result.user), telegram: publicTelegramUser(identity.user) });
}));

const handleStarsUpdate = createStarsUpdateHandler({ transaction });
app.post("/api/telegram/webhook", asyncRoute(async (req, res) => {
  const config = getTelegramBotRuntimeConfig();
  if (!config.webhookEnabled) return res.status(404).json({ error: "Telegram webhook не настроен" });
  const receivedSecret = String(req.get("X-Telegram-Bot-Api-Secret-Token") || "");
  if (!safeSecretEqual(receivedSecret, config.webhookSecret)) {
    return res.status(401).json({ error: "Неверный Telegram webhook secret" });
  }

  const handled = await handleStarsUpdate(req.body);
  if (handled) return res.json(handled);
  const reply = telegramLaunchReply(req.body, config);
  if (reply) return res.json({ method: "sendMessage", ...reply });
  return res.json({ ok: true });
}));

app.post("/api/waitlist", waitlistRateLimit, asyncRoute(async (req, res) => {
  if (!TELEGRAM_WAITLIST_ENABLED) return res.sendStatus(404);
  const username = normalizeWaitlistTelegram(req.body?.telegram);
  if (!username) {
    return res.status(400).json({ error: "Введите имя пользователя Telegram, например @username или https://t.me/username." });
  }

  await query(
    "INSERT INTO application_settings (key,value_text) VALUES ($1,$2) ON CONFLICT (key) DO NOTHING",
    [`${TELEGRAM_WAITLIST_KEY_PREFIX}${username}`, new Date().toISOString()],
  );
  return res.json({ ok: true });
}));

registerTelegramWaitlistReader(app, { requireAuth, asyncRoute, query });

app.get("/api/healthz", asyncRoute(async (_req, res) => {
  await query("SELECT 1 AS ok");
  res.json({
    ok: true,
    service: sphereApplication ? `rollapp-${applicationId}` : "rollapp",
    version: process.env.APP_VERSION || "development",
    capabilities: {
      notifications: notificationsConfigured || previewSubscriptionNotifications,
      ...(previewSubscriptionNotifications && { previewSubscriptionNotifications: true }),
      ...(previewSubscriptionWorker && { previewSubscriptionWorker: previewSubscriptionWorker.healthy() }),
      notificationsWorker: notificationWorkerHealthy(),
      friendMap: friendMapAvailable && Boolean(process.env.ROLLAPP_YANDEX_MAPS_API_KEY),
      marketplaceDirect: true,
      wishDemand: wishDemandAvailable,
      nativeDeviceAuth: nativeDeviceAuthEnabled,
      marketplaceSettlements: process.env.ROLLAPP_MARKETPLACE_SETTLEMENTS_ENABLED === "true",
      marketplaceAi: sharedAiConfigured(),
      defaultAiProvider: yandexAiConfig().enabled ? "yandex" : process.env.OPENROUTER_API_KEY ? "openrouter" : null,
      personalAiCredentials: userCredentialsConfigured(),
      privateNotes: getYandexDiskConfig().enabled,
      ...(diskSyncAvailable && { diskSync: true }),
      ...(profileDiskEnabled() && { diskProfile: getYandexDiskConfig().enabled }),
    },
  });
}));

app.get("/api/media/:id", asyncRoute(async (req, res) => {
  const result = await query("SELECT id,mime_type,image_data,size_bytes FROM wish_images WHERE id=$1", [req.params.id]);
  if (!result.rowCount) return res.status(404).json({ error: "Изображение не найдено" });
  const image = result.rows[0];
  res.set({
    "Cache-Control": "public, max-age=31536000, immutable",
    "Content-Length": String(image.size_bytes),
    ETag: `"${image.id}"`,
  });
  res.type(image.mime_type).send(image.image_data);
}));

app.post("/api/uploads/images", requireAuth, imageUploadRateLimit, imageUploadBody, asyncRoute(async (req, res) => {
  const declaredType = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
  const detectedType = detectImageMimeType(req.body);
  if (!imageMimeTypes.has(declaredType) || detectedType !== declaredType || !req.body?.length) {
    return res.status(400).json({ error: "Загрузите изображение JPG, PNG или WEBP" });
  }
  const id = randomUUID();
  await query(
    "INSERT INTO wish_images (id,user_id,mime_type,image_data,size_bytes) VALUES ($1,$2,$3,$4,$5)",
    [id, req.user.id, detectedType, req.body, req.body.length],
  );
  res.status(201).json({ id, imageUrl: `/api/media/${id}` });
}));

app.delete("/api/uploads/images/:id", requireAuth, asyncRoute(async (req, res) => {
  const imageUrl = `/api/media/${req.params.id}`;
  if (await imageIsInUse(query, req.user.id, imageUrl)) {
    return res.status(409).json({ error: "Изображение уже используется" });
  }
  const deleted = await query("DELETE FROM wish_images WHERE id=$1 AND user_id=$2 RETURNING id", [req.params.id, req.user.id]);
  if (!deleted.rowCount) return res.status(404).json({ error: "Изображение не найдено" });
  res.json({ ok: true });
}));

app.post("/api/auth/password-reset/request", requireLegacySignIn, passwordResetRequestRateLimit, asyncRoute(async (req, res) => {
  const emailConfig = getEmailConfig();
  const origin = getPasswordResetOrigin();
  if (!emailConfig.enabled || !origin) {
    return res.status(503).json({
      error: "Восстановление пароля временно недоступно",
      code: "PASSWORD_RESET_UNAVAILABLE",
    });
  }

  const parsed = passwordResetRequestSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Введите корректный email" });

  res.status(202).json(passwordResetRequestResponse);
  trackBackgroundTask(processPasswordResetRequest(parsed.data.email, origin));
}));

app.post("/api/auth/password-reset/confirm", requireLegacySignIn, authRateLimit, asyncRoute(async (req, res) => {
  const parsed = passwordResetConfirmSchema.safeParse(req.body);
  if (!parsed.success) {
    const invalidPassword = parsed.error.issues.some((issue) => issue.path[0] === "password");
    return res.status(400).json(invalidPassword
      ? { error: "Пароль должен содержать от 8 до 128 символов", code: "PASSWORD_RESET_PASSWORD_INVALID" }
      : invalidPasswordResetResponse);
  }

  const tokenHash = hashToken(parsed.data.token);
  const candidate = await query(
    `SELECT t.user_id,u.email FROM password_reset_tokens t
     JOIN users u ON u.id=t.user_id
     WHERE t.token_hash=$1 AND t.delivery_status='sent'
       AND t.consumed_at IS NULL AND t.expires_at>$2`,
    [tokenHash, new Date()],
  );
  const candidateUserId = candidate.rows[0]?.user_id;
  const candidateEmail = candidate.rows[0]?.email;
  if (!candidateUserId || !candidateEmail) return res.status(400).json(invalidPasswordResetResponse);

  const passwordHash = await hashPassword(parsed.data.password);
  const now = new Date();
  const result = await withMutationLock(`password-auth:${candidateEmail}`, () => transaction(async (client) => {
    const lockedUser = await client.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [candidateUserId]);
    if (!lockedUser.rowCount) return { kind: "invalid" };
    const claimed = await client.query(
      `UPDATE password_reset_tokens SET consumed_at=$1
       WHERE token_hash=$2 AND delivery_status='sent'
         AND user_id=$3 AND consumed_at IS NULL AND expires_at>$1
       RETURNING user_id`,
      [now, tokenHash, candidateUserId],
    );
    const userId = claimed.rows[0]?.user_id;
    if (!userId) return { kind: "invalid" };

    await client.query("UPDATE users SET password_hash=$1 WHERE id=$2", [passwordHash, userId]);
    await client.query(
      "UPDATE password_reset_tokens SET consumed_at=COALESCE(consumed_at,$1) WHERE user_id=$2",
      [now, userId],
    );
    await client.query("DELETE FROM sessions WHERE user_id=$1", [userId]);
    return { kind: "success", userId };
  }));

  if (result.kind !== "success") return res.status(400).json(invalidPasswordResetResponse);
  if (req.user?.id === result.userId) clearActiveSession(res);
  return res.json({ ok: true });
}));

app.post("/api/auth/invite/validate", inviteValidationRateLimit, asyncRoute(async (req, res) => {
  res.set("Cache-Control", "no-store");
  const invite = await findActiveAccountInvite(query, req.body?.invite);
  if (!invite) return res.status(403).json(invalidInvite);
  return res.json({ valid: true, email: invite.recipient_email, expiresAt: invite.expires_at });
}));

app.post("/api/auth/register", authRateLimit, (_req, res) => {
  res.status(403).json({ error: "Регистрация доступна только через Яндекс ID по приглашению", code: "YANDEX_REGISTRATION_REQUIRED" });
});

function buildAccountInviteUrl(origin, token) {
  return new URL(localizedPageUrl(`/register#${new URLSearchParams({ invite: token })}`), origin).href;
}

app.get("/api/me/invites", requireAuth, asyncRoute(async (req, res) => {
  if (!req.user.can_invite) return res.status(403).json({ error: "Нет права отправлять приглашения" });
  const result = await query(
    `SELECT id,recipient_email,created_at,expires_at,CASE
       WHEN consumed_by IS NOT NULL OR consumed_at IS NOT NULL THEN 'accepted'
       WHEN expires_at<=CURRENT_TIMESTAMP THEN 'expired'
       WHEN delivery_status='pending' AND created_at<=CURRENT_TIMESTAMP - $2::int * INTERVAL '1 millisecond' THEN 'failed'
       ELSE delivery_status END AS status,
       NOT EXISTS (SELECT 1 FROM account_invites accepted WHERE accepted.created_by=invite.created_by
         AND accepted.recipient_email=invite.recipient_email AND accepted.consumed_at>=invite.created_at) AS can_resend
     FROM account_invites invite WHERE created_by=$1 ORDER BY created_at DESC LIMIT 100`,
    [req.user.id, INVITE_DELIVERY_WINDOW_MS],
  );
  const origin = getPasswordResetOrigin();
  res.set("Cache-Control", "private, no-store").json({ invites: result.rows.map(row => {
    const shareToken = origin && row.status === "sent" ? accountInviteShareToken(row.id) : null;
    return {
      id: row.id, email: row.recipient_email, createdAt: row.created_at,
      expiresAt: row.expires_at, status: row.status, canResend: row.can_resend,
      ...(shareToken && { copyUrl: buildAccountInviteUrl(origin, shareToken) }),
    };
  }) });
}));

async function deliverAccountInvite(res, { creatorId, email, previousId }) {
  const origin = getPasswordResetOrigin();
  if (!origin || !getEmailConfig().enabled) return res.status(503).json({ error: "Отправка почты не настроена" });
  const created = await transaction(client => prepareAccountInvite(client, { creatorId, email, previousId, isMemoryDatabase }));
  if (created.error) return res.status(created.status).json({ error: created.error });
  const { invite, previousCreatedAt } = created;
  const inviteUrl = buildAccountInviteUrl(origin, invite.token);
  try {
    await sendAccountInviteEmail({ to: invite.email, inviteUrl, requestId: invite.id });
  } catch (error) {
    await query("UPDATE account_invites SET delivery_status='failed' WHERE id=$1 AND delivery_status='pending'", [invite.id]);
    console.error(`[account-invite] Delivery failed: ${error.message}`);
    return res.status(502).json({ error: "Не удалось отправить приглашение" });
  }
  const confirmed = await transaction(client => confirmAccountInviteDelivery(client, invite, isMemoryDatabase, previousCreatedAt));
  if (confirmed.error) return res.status(confirmed.status).json({ error: confirmed.error });
  res.status(201).json({ id: invite.id, email: invite.email, expiresAt: invite.expiresAt });
}

app.post("/api/me/invites", requireAuth, inviteRateLimit, asyncRoute(async (req, res) => {
  if (!req.user.can_invite) return res.status(403).json({ error: "Нет права отправлять приглашения" });
  const parsed = z.object({ email: z.string().trim().email().max(160).transform(value => value.toLowerCase()) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Укажите корректный email" });
  return deliverAccountInvite(res, { creatorId: req.user.id, email: parsed.data.email });
}));

app.post("/api/me/invites/:id/resend", requireAuth, inviteRateLimit, asyncRoute(async (req, res) => {
  if (!req.user.can_invite) return res.status(403).json({ error: "Нет права отправлять приглашения" });
  const parsed = z.string().uuid().safeParse(req.params.id);
  if (!parsed.success) return res.status(404).json({ error: "Приглашение не найдено" });
  return deliverAccountInvite(res, { creatorId: req.user.id, previousId: parsed.data });
}));

app.post("/api/me/member-number/draw", requireAuth, requireMemberNumberAccount, authRateLimit, asyncRoute(async (req, res) => {
  const drawn = await transaction(async client => {
    await lockMembership(client, isMemoryDatabase);
    const member = await client.query("SELECT member_number FROM users WHERE id=$1 FOR UPDATE", [req.user.id]);
    if (!member.rowCount) return null;
    let number = member.rows[0].member_number;
    if (number == null) {
      const occupied = await client.query("SELECT member_number FROM users WHERE member_number IS NOT NULL");
      number = drawAvailableNumber(new Set(occupied.rows.map(row => Number(row.member_number))));
      if (number == null) return { full: true };
      await client.query("UPDATE users SET member_number=$1 WHERE id=$2", [number, req.user.id]);
    }
    const nonce = randomBytes(32).toString("hex");
    const receiptHash = createHash("sha256").update(`rollapp-member-v1:${req.user.id}:${number}:${nonce}`).digest("hex");
    await client.query("INSERT INTO membership_receipts (user_id,member_number,nonce,receipt_hash) VALUES ($1,$2,$3,$4) ON CONFLICT (user_id) DO NOTHING", [req.user.id, number, nonce, receiptHash]);
    const saved = await client.query("SELECT member_number,nonce,receipt_hash,chain,chain_transaction,chain_status FROM membership_receipts WHERE user_id=$1", [req.user.id]);
    if (Number(saved.rows[0]?.member_number) !== Number(number)) throw new Error("Номер участника и квитанция не совпадают");
    return { number: formatMemberNumber(number), nonce: saved.rows[0]?.nonce || null, receiptHash: saved.rows[0]?.receipt_hash || null,
      chain: saved.rows[0]?.chain || null, chainTransaction: saved.rows[0]?.chain_transaction || null,
      chainStatus: saved.rows[0]?.chain_status || "pending" };
  });
  if (!drawn) return res.status(404).json({ error: "Аккаунт не найден" });
  if (drawn.full) return res.status(409).json({ error: "Свободных номеров больше нет" });
  memberAnchor.kick();
  res.set("Cache-Control", "no-store").json(drawn);
}));

app.get("/api/me/member-number", requireAuth, requireMemberNumberAccount, asyncRoute(async (req, res) => {
  const found = await query("SELECT member_number,nonce,receipt_hash,chain,chain_transaction,chain_status FROM membership_receipts WHERE user_id=$1", [req.user.id]);
  const row = found.rows[0];
  res.set("Cache-Control", "no-store").json(row ? {
    number: formatMemberNumber(row.member_number), nonce: row.nonce, receiptHash: row.receipt_hash,
    chain: row.chain, chainTransaction: row.chain_transaction, chainStatus: row.chain_status,
  } : { number: null });
}));

app.post("/api/auth/login", requireLegacySignIn, authRateLimit, requireAddAccountSession, asyncRoute(async (req, res) => {
  const parsed = credentialsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Введите корректные email и пароль" });
  const authenticated = await withMutationLock(`password-auth:${parsed.data.email}`, () => transaction(async (client) => {
    const result = await client.query("SELECT * FROM users WHERE email = $1 FOR UPDATE", [parsed.data.email]);
    const user = result.rows[0];
    if (!user || !(await verifyPassword(parsed.data.password, user.password_hash))) return null;
    const session = await createSessionRecord(client, user.id);
    return { session, user };
  }));
  if (!authenticated) {
    return res.status(401).json({ error: "Неверные email или пароль" });
  }
  const user = await cleanAuthenticatedUser(authenticated.user);
  await setAuthenticatedSession(req, res, authenticated.session, authenticated.user.id, { addAccount: addAccountRequested(req) });
  res.json({ user });
}));

app.post("/api/auth/demo", requireLegacySignIn, asyncRoute(async (req, res) => {
  if (process.env.DEMO_MODE === "false") return res.status(404).json({ error: "Демо-вход отключён" });
  const result = await query("SELECT * FROM users WHERE email = $1", ["demo@rollapp.test"]);
  if (!result.rowCount) return res.status(404).json({ error: "Демо-профиль не найден" });
  await createSession(req, res, result.rows[0].id);
  res.json({ user: await cleanAuthenticatedUser(result.rows[0]) });
}));

registerAccountRoutes(app, { requireAuth, asyncRoute });
registerAndroidAuthRoutes(app, {
  enabled: isProduction && process.env.ROLLAPP_ANDROID_AUTH_ENABLED === "true",
  limit: authRateLimit,
  asyncRoute,
  requireAuth,
  parseForm: express.urlencoded({ extended: false, limit: "2kb", parameterLimit: 5 }),
  query,
  transaction,
  createSessionRecord,
  setSession: setAuthenticatedSession,
});
registerNativeDeviceAuthRoutes(app, {
  enabled: isProduction && process.env.ROLLAPP_NATIVE_DEVICE_AUTH_ENABLED === "true",
  limit: authRateLimit,
  asyncRoute,
  requireAuth,
  query,
  transaction,
  createSessionRecord,
  setSession: setAuthenticatedSession,
});
registerNativeDeviceAuthRoutes(app, {
  enabled: nativeDeviceAuthEnabled,
  limit: authRateLimit,
  requireAuth,
  asyncRoute,
  query,
  transaction,
  createSessionRecord,
  setSession: setAuthenticatedSession,
});
if (domainCookies && !sphereApplication) {
  app.get("/api/auth/sphere-session", asyncRoute(async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (req.hostname !== domainCookies.domain || req.protocol !== "https") return res.sendStatus(404);
    const next = safeOauthReturnPath(req.query.next, "");
    const destination = next ? sphereSessionDestination(next) : null;
    if (!destination) return res.sendStatus(400);
    if (!req.user) return res.redirect(303, localizedPageUrl(`/login?next=${encodeURIComponent(next)}`));
    await promoteLegacySession(req, res);
    return res.redirect(303, destination);
  }));
}

app.post("/api/me/phone/request", requireAuth, asyncRoute(async (req, res) => {
  await startPhoneChallenge(req, res, { purpose: "link", userId: req.user.id });
}));

app.post("/api/me/phone/verify", requireAuth, asyncRoute(async (req, res) => {
  await verifyPhoneChallenge(req, res, { purpose: "link", userId: req.user.id });
}));

app.post("/api/me/telegram/link", requireAuth, authRateLimit, asyncRoute(async (req, res) => {
  let identity;
  try {
    ({ identity } = parseTelegramRequest(req.body));
  } catch (error) {
    return respondTelegramAuthError(res, error);
  }

  let result;
  try {
    result = await withMutationLock(`telegram-link:${identity.user.id}`, () => transaction(
      (client) => saveTelegramIdentity(client, identity.user, req.user.id),
    ));
  } catch (error) {
    if (error.code === "23505") result = { kind: "conflict" };
    else throw error;
  }
  if (result.kind === "conflict") {
    return res.status(409).json({
      error: "Этот Telegram уже привязан к другому аккаунту",
      code: "TELEGRAM_IDENTITY_CONFLICT",
    });
  }
  return res.json({ user: await cleanAuthenticatedUser(req.user), telegram: publicTelegramUser(identity.user) });
}));

app.get("/api/me", asyncRoute(async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  if (!req.user) return res.json({ user: null });
  let row = req.user;
  let profileStorage;
  if (row.disk_profile_head) {
    try {
      row = await diskProfiles.read(row);
      profileStorage = { state: "disk" };
    } catch (error) {
      if (!(error instanceof DiskNotesError)) throw error;
      profileStorage = { state: "unavailable", code: error.code };
    }
  }
  res.json({ user: await cleanAuthenticatedUser(row), ...(profileStorage && { profileStorage }) });
}));

registerPrivateFiles(app, { query, requireAuth, asyncRoute });

const openRouterCredentialRow = (userId) => readOpenRouterCredential(query, userId);

async function resolveOpenRouterApiKey(userId) {
  const credential = await openRouterCredentialRow(userId);
  return resolveAiCredential(credential, { userId });
}

registerOpenRouterRoutes(app, { query, requireAuth, authRateLimit, asyncRoute });

app.get("/api/sphere-shares/incoming", requireAuth, requireBusinessAccount, asyncRoute(async (req, res) => {
  const result = await query(
    `SELECT s.sphere,s.section,s.created_at,u.id,u.username,u.name,u.avatar_url,u.account_type
     FROM sphere_section_shares s
     JOIN users u ON u.id=s.owner_user_id
     WHERE s.viewer_user_id=$1 AND s.sphere<>'brand-offers'
     ORDER BY s.created_at DESC,u.name,s.sphere,s.section`,
    [req.user.id],
  );
  res.set("Cache-Control", "private, no-store");
  const { addresses } = await profileDirectory(query);
  return res.json({
    shares: result.rows.filter((row) => canBusinessAccessSection(req.user, row.sphere, row.section)).map(row => incomingSphereShare(row, addresses)),
  });
}));

app.get("/api/sphere-shares/context", requireAuth, asyncRoute(async (req, res) => {
  const { sphere, section } = sphereSectionStorageScope(String(req.query.sphere || ""), String(req.query.section || ""));
  const access = await sphereShareOwner(req.user, req.query.owner, sphere, section);
  if (access.error) return res.status(access.status).json({ error: access.error, code: access.code });
  let people = [];
  if (access.isOwner) {
    const result = await query(
      `SELECT u.id,u.username,u.name,u.avatar_url,u.account_type,u.business_category,u.seller_space,s.section AS grant_section
       FROM sphere_section_shares s
       JOIN users u ON u.id=s.viewer_user_id
       WHERE s.owner_user_id=$1 AND s.sphere=$2 AND (s.section=$3 OR ($2='wishlist' AND s.section='wishlist'))
         AND u.account_type='business'
       ORDER BY u.name,u.username,s.section`,
      [access.owner.id, sphere, section],
    );
    people = result.rows.filter((row) => canBusinessAccessSection(row, sphere, section))
      .map((row) => ({ ...shareUser(row), grantSection: row.grant_section }));
  }
  res.set("Cache-Control", "private, no-store");
  const { addresses } = await profileDirectory(query);
  return res.json({ owner: shareUser(access.owner, addresses), people, requests: [], isOwner: access.isOwner, ...canonicalSphereSection(sphere, section) });
}));

app.get("/api/business-catalog/:sphere", requireAuth, requirePrivateSphereOwner, asyncRoute(async (req, res) => {
  const { sphere } = req.params;
  if (req.user.account_type !== "personal") return res.status(403).json({ error: "Каталог доступен личным аккаунтам" });
  if (!BUSINESS_OFFER_SPHERES.includes(sphere)) return res.status(404).json({ error: "Каталог не найден" });
  const category = BUSINESS_CATEGORIES.find(item => item.sphere === sphere);
  const { rows } = await query(
    `SELECT u.id,u.username,u.name,u.avatar_url AS "avatarUrl", (s.owner_user_id IS NOT NULL) AS "offerConsent"
     FROM users u
     LEFT JOIN sphere_section_shares s ON s.owner_user_id=$1 AND s.viewer_user_id=u.id
       AND s.sphere='brand-offers' AND s.section='needs'
     WHERE u.account_type='business' AND u.business_category=$2 AND u.id<>$1
     ORDER BY lower(u.name),u.username`,
    [req.user.id, category.id],
  );
  const { addresses } = await profileDirectory(query);
  res.set("Cache-Control", "private, no-store").json({ accounts: rows.map(({ id, ...row }) => ({ ...row, profileSlug: addresses.get(id) })) });
}));

function retiredBusinessShare(_req, res) {
  return res.set("Cache-Control", "private, no-store").status(410).json({
    error: "Новые доступы к личным разделам закрыты. Предложения можно разрешить в каталоге брендов.",
    code: "BUSINESS_SHARE_RETIRED",
  });
}

app.get("/api/sphere-shares/candidates", requireAuth, requireShareOwner, retiredBusinessShare);
app.get("/api/business-access/users", requireAuth, requireBusinessAccount, retiredBusinessShare);

app.get("/api/business-access/requests", requireAuth, requireBusinessAccount, asyncRoute(async (req, res) => {
  const result = await readBusinessAccessSnapshot(query, req.user.id);
  const rows = result.rows.filter((row) => canBusinessAccessSection(req.user, row.sphere, row.section));
  res.set("Cache-Control", "private, no-store");
  return res.json({
    shares: rows.filter((row) => row.request_id === null).map((row) => incomingSphereShare(row)),
    requests: rows.filter((row) => row.request_id !== null).map((row) => ({
      id: row.request_id,
      ...canonicalSphereSection(row.sphere, row.section),
      message: row.message,
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      respondedAt: row.responded_at,
      owner: shareUser(row),
    })),
  });
}));

app.post("/api/business-access/requests", requireAuth, requireBusinessAccount, retiredBusinessShare);

app.delete("/api/business-access/requests/:requestId", requireAuth, requireBusinessAccount, asyncRoute(async (req, res) => {
  const result = await query(
    `UPDATE sphere_access_requests
     SET status='cancelled',updated_at=CURRENT_TIMESTAMP,responded_at=CURRENT_TIMESTAMP
     WHERE id=$1 AND requester_user_id=$2 AND status='pending'
     RETURNING id`,
    [req.params.requestId, req.user.id],
  );
  if (!result.rowCount) return res.status(404).json({ error: "Активный запрос не найден" });
  res.set("Cache-Control", "private, no-store");
  return res.json({ cancelled: true });
}));

app.post("/api/sphere-access-requests/:requestId/respond", requireAuth, retiredBusinessShare);

app.post("/api/sphere-shares", requireAuth, requireShareOwner, asyncRoute(async (req, res) => {
  const parsed = z.object({
    viewerId: z.string().trim().min(1).max(100),
    sphere: z.string().trim().min(1).max(40),
    section: z.string().trim().min(1).max(80),
    granted: z.boolean(),
  }).strict().safeParse(req.body);
  if (!parsed.success || !isSphereSection(parsed.data?.sphere, parsed.data?.section)) {
    return res.status(400).json({ error: "Не удалось изменить доступ к разделу" });
  }
  if (parsed.data.granted) return retiredBusinessShare(req, res);
  const { viewerId } = parsed.data;
  const { sphere, section } = sphereSectionStorageScope(parsed.data.sphere, parsed.data.section);
  if (viewerId === req.user.id) return res.status(400).json({ error: "Владелец уже имеет доступ к разделу" });
  if (!(await query("SELECT id FROM users WHERE id=$1", [viewerId])).rowCount) {
    return res.status(404).json({ error: "Пользователь не найден" });
  }
  await transaction(async (client) => {
    await lockBusinessAccess(client, viewerId);
    await client.query(
      `DELETE FROM sphere_section_shares
       WHERE owner_user_id=$1 AND viewer_user_id=$2 AND sphere=$3 AND section=$4`,
      [req.user.id, viewerId, sphere, section],
    );
  });
  res.set("Cache-Control", "private, no-store");
  return res.json({ granted: false });
}));

const diskProfiles = createDiskProfileStorage({ query, transaction, updateProfile: saveProfile });

async function saveProfile(userId, patch, prepare) {
  const saved = await transaction(async (client) => {
    await lockProfileUsernames(client, isMemoryDatabase);
    const storage = prepare ? await prepare(client) : null;
    const previous = storage?.previous || (await client.query("SELECT * FROM users WHERE id=$1 FOR UPDATE", [userId])).rows[0];
    if (!previous) throw profileDiskConflict();
    if (!storage && previous.disk_profile_head) throw profileDiskConflict();
    const next = storage?.next || patchEditableProfile(editableProfile(previous), patch);
    await preserveProfileUsername(client, userId, previous.username);
    await preserveProfileUsername(client, userId, next.username);
    if (next.name !== previous.name) await saveProfileAddress(client, { ...previous, name: next.name }, previous);
    const enabledSpheres = patch.enabledSpheres === undefined && patch.commercePreferences === undefined
      ? null
      : mergeProfileSectionPreferences(previous.enabled_spheres,
        patch.enabledSpheres && normalizeEnabledSpheres(patch.enabledSpheres, previous.account_type),
        patch.commercePreferences);
    const enabledPlanningSections = patch.enabledPlanningSections === undefined
      ? null
      : normalizeEnabledPlanningSections(patch.enabledPlanningSections);
    const params = [next.name, next.username, next.bio, next.birthday, next.avatar_url, userId,
      storage || patch.wishlistLinks ? JSON.stringify(next.wishlist_links) : null, enabledSpheres, enabledPlanningSections];
    if (storage) params.push(storage.nextHead);
    return (await client.query(
      `UPDATE users SET name=$1,username=$2,bio=$3,birthday=$4,avatar_url=$5,
       wishlist_links=COALESCE($7::jsonb,wishlist_links),enabled_spheres=COALESCE($8::text[],enabled_spheres),
       enabled_planning_sections=COALESCE($9::text[],enabled_planning_sections)
       ${storage ? ",disk_profile_head=$10" : ""} WHERE id=$6 RETURNING *`,
      params,
    )).rows[0];
  });
  invalidateProfileDirectory(query);
  return saved;
}

function sendDiskProfileError(res, error) {
  if (!(error instanceof DiskNotesError)) throw error;
  const message = error.code === "DISK_RECONNECT"
    ? "Подключите Яндекс Диск снова, чтобы сохранить профиль."
    : error.message;
  return res.status(error.status).json({ error: message, code: error.code });
}

app.get("/api/me/disk-profile", requireAuth, asyncRoute(async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  const state = await diskProfiles.state(req.user);
  let available = state.active;
  if (state.active) {
    try { await diskProfiles.read(req.user); }
    catch (error) {
      if (!(error instanceof DiskNotesError)) throw error;
      available = false;
    }
  }
  res.json({ ...state, enabled: state.enabled && !diskSyncAvailable, available });
}));

app.post("/api/me/disk-profile", requireAuth, authRateLimit, asyncRoute(async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  if (req.body?.ownerId !== req.user.id) return res.status(403).json({ error: "Аккаунт изменился. Откройте настройки заново." });
  if (diskSyncAvailable) return res.status(409).json({ error: "Настройте синхронизацию полной копии в разделе Yandex ID." });
  try {
    const row = await diskProfiles.save(req.user, {}, { activate: true });
    res.json({ user: await cleanAuthenticatedUser(row), active: true, available: true });
  } catch (error) { return sendDiskProfileError(res, error); }
}));

app.patch("/api/me", requireAuth, asyncRoute(async (req, res) => {
  const parsed = z.object({
    name: z.string().trim().min(2).max(80).optional(),
    username: z.string().trim().toLowerCase().regex(/^[a-z0-9-]{3,32}$/).optional(),
    bio: z.string().trim().max(300).optional(),
    birthday: birthdaySchema.nullable().optional(),
    avatarUrl: avatarUrlSchema.optional(),
    wishlistLinks: profileWishlistLinksPatchSchema.optional(),
    enabledSpheres: profileSpheresPatchSchema.optional(),
    enabledPlanningSections: profilePlanningSectionsPatchSchema.optional(),
    commercePreferences: profileCommercePatchSchema.optional(),
  }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Не удалось сохранить: проверьте формат полей" });
  if (parsed.data.enabledSpheres && req.user.account_type !== "personal") {
    return res.status(403).json({ error: "Сферы настраиваются только в личном аккаунте" });
  }
  if (parsed.data.username && isReservedProfileUsername(parsed.data.username)) {
    return res.status(409).json({ error: "Этот адрес зарезервирован сервисом — выберите другое имя профиля" });
  }
  const uploadedAvatarId = parsed.data.avatarUrl?.match(uploadedMediaUrlPattern)?.[1];
  if (uploadedAvatarId) {
    const uploadedAvatar = await query("SELECT 1 FROM wish_images WHERE id=$1 AND user_id=$2 LIMIT 1", [uploadedAvatarId, req.user.id]);
    if (!uploadedAvatar.rowCount) return res.status(400).json({ error: "Загруженное изображение не найдено" });
  }
  try {
    const { enabledPlanningSections, commercePreferences } = parsed.data;
    const onlyPreference = Object.keys(parsed.data).length === 1;
    const row = onlyPreference && commercePreferences
      ? await saveCommercePreferences(transaction, req.user.id, commercePreferences)
      : onlyPreference && enabledPlanningSections
        ? await saveProfilePlanningSections(query, req.user.id, enabledPlanningSections)
        : await diskProfiles.save(req.user, parsed.data);
    if (!row) return res.status(401).json({ error: "Сначала войдите в аккаунт" });
    res.json({ user: await cleanAuthenticatedUser(row) });
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ error: "Такое имя профиля уже занято" });
    return sendDiskProfileError(res, error);
  }
}));

async function getLists(userId) {
  const result = await query(
    `SELECT l.*,COALESCE(counts.wish_count,0) AS wish_count
     FROM wishlists l
     LEFT JOIN (
       SELECT ww.wishlist_id,COUNT(*) AS wish_count
       FROM wishlist_wishes ww
       JOIN wishlists owned_list ON owned_list.id=ww.wishlist_id AND owned_list.user_id=$1
       JOIN wishes w ON w.id=ww.wish_id
       WHERE w.status='active'
       GROUP BY ww.wishlist_id
     ) counts ON counts.wishlist_id=l.id
     WHERE l.user_id=$1 ORDER BY l.created_at`,
    [userId],
  );
  return result.rows.map(mapList);
}

async function getWishes(userId, viewerId = null, includePrivate = false, grantedSpaces = []) {
  const params = [userId];
  if (!includePrivate && grantedSpaces.length) params.push(grantedSpaces);
  const privacyClause = wishlistWishVisibility({ includePrivate, grantedSpaces });
  const result = await query(
    `SELECT w.* FROM wishes w WHERE w.user_id=$1 ${privacyClause}
     ORDER BY w.sort_order ASC, w.created_at DESC`,
    params,
  );
  const wishes = result.rows.map(mapWish);
  if (!wishes.length) return wishes;

  const wishIds = wishes.map((wish) => wish.id);
  const wishIdPlaceholders = wishIds.map((_, index) => `$${index + 1}`).join(",");
  const likedWishIdPlaceholders = wishIds.map((_, index) => `$${index + 2}`).join(",");
  const saleWishIds = wishes
    .filter(({ status, space }) => status === "fulfilled" && (space === null || isWishSaleSpace(space)))
    .map(({ id }) => id);
  const [links, reservations, likes, participants, sales] = await Promise.all([
    query(
      `SELECT wish_id,wishlist_id FROM wishlist_wishes WHERE wish_id IN (${wishIdPlaceholders})`,
      wishIds,
    ),
    viewerId === userId
      ? Promise.resolve({ rows: [] })
      : query(
        `SELECT wish_id,user_id FROM reservations
         WHERE wish_id IN (${wishIdPlaceholders}) AND status IN ('reserved','multiple')`,
        wishIds,
      ),
    viewerId && viewerId !== userId
      ? query(
        `SELECT source_wish_id FROM wishes
         WHERE user_id=$1 AND source_wish_id IN (${likedWishIdPlaceholders})`,
        [viewerId, ...wishIds],
      )
      : Promise.resolve({ rows: [] }),
    viewerId === userId
      ? query(
        `SELECT p.wish_id,u.id,u.username,u.name,u.avatar_url FROM wish_participants p
         JOIN wishes w ON w.id=p.wish_id JOIN users u ON u.id=p.user_id
         WHERE w.user_id=$1 ORDER BY p.created_at,u.id`,
        [userId],
      )
      : Promise.resolve({ rows: [] }),
    saleWishIds.length ? query(
      `SELECT i.id,i.space,${activeWishlistListing("i", "u")} AS active,p.published AS page_published
       FROM wishlist_business_items i
       JOIN wishlist_business_pages p ON p.business_user_id=i.business_user_id AND p.space=i.space
       JOIN users u ON u.id=i.business_user_id
       WHERE i.business_user_id=$1 AND i.id=ANY($2::text[])
         ${viewerId === userId ? "" : `AND ${activeWishlistListing("i", "u")} AND p.published`}`,
      [userId, saleWishIds.map(wishSaleIdForWish)],
    ) : Promise.resolve({ rows: [] }),
  ]);
  const listIdsByWish = new Map();
  for (const row of links.rows) {
    if (!listIdsByWish.has(row.wish_id)) listIdsByWish.set(row.wish_id, []);
    listIdsByWish.get(row.wish_id).push(row.wishlist_id);
  }
  const reservationsByWish = new Map();
  for (const row of reservations.rows) {
    if (!reservationsByWish.has(row.wish_id)) reservationsByWish.set(row.wish_id, []);
    reservationsByWish.get(row.wish_id).push(row.user_id);
  }
  const likedWishIds = new Set(likes.rows.map((row) => row.source_wish_id));
  const saleByWishId = wishSaleStateByWishId(saleWishIds, sales.rows);
  const participantsByWish = new Map();
  for (const row of participants.rows) {
    if (!participantsByWish.has(row.wish_id)) participantsByWish.set(row.wish_id, []);
    participantsByWish.get(row.wish_id).push(shareUser(row));
  }
  for (const wish of wishes) {
    wish.listIds = listIdsByWish.get(wish.id) || [];
    const sale = saleByWishId.get(wish.id);
    if (sale) wish.sale = sale;
    if (viewerId === userId) {
      wish.participants = participantsByWish.get(wish.id) || [];
      wish.reservationCount = 0;
      wish.reservedByMe = false;
      wish.likedByMe = false;
    } else {
      const reservingUserIds = reservationsByWish.get(wish.id) || [];
      wish.reservationCount = reservingUserIds.length;
      wish.reservedByMe = reservingUserIds.includes(viewerId);
      wish.likedByMe = likedWishIds.has(wish.id);
    }
  }
  return wishes;
}

async function getSharedWishes(userId) {
  const result = await query(
    `SELECT w.*,u.name AS owner_name,u.username AS owner_username,u.avatar_url AS owner_avatar_url
     FROM wish_participants p JOIN wishes w ON w.id=p.wish_id JOIN users u ON u.id=w.user_id
     WHERE p.user_id=$1 ORDER BY p.created_at DESC,w.id`,
    [userId],
  );
  const legacySpaces = new Map();
  if (result.rows.some((row) => !listSpaceValues.includes(row.space))) {
    const links = await query(
      `SELECT p.wish_id,l.space FROM wish_participants p
       JOIN wishes w ON w.id=p.wish_id
       JOIN wishlist_wishes ww ON ww.wish_id=w.id
       JOIN wishlists l ON l.id=ww.wishlist_id AND l.user_id=w.user_id
       WHERE p.user_id=$1 AND w.space IS NULL
         AND (l.title<>'Мои желания' OR l.description<>'Всё, чему я буду рад')
       ORDER BY l.created_at,l.id`,
      [userId],
    );
    for (const { wish_id, space } of links.rows) {
      if (!legacySpaces.has(wish_id) && listSpaceValues.includes(space)) legacySpaces.set(wish_id, space);
    }
  }
  return result.rows.map((row) => ({
    ...mapWish(row),
    space: listSpaceValues.includes(row.space) ? row.space : legacySpaces.get(row.id) || "products",
    sharedBy: { id: row.user_id, name: row.owner_name, username: row.owner_username, avatarUrl: row.owner_avatar_url },
  }));
}

async function canViewWish(wish, viewerId, shareToken = "", client = null) {
  const runQuery = client ? (...args) => client.query(...args) : query;
  if (wish.user_id === viewerId) return true;
  if (viewerId) {
    const grant = await runQuery(`SELECT u.account_type,u.business_category,u.seller_space,s.section FROM sphere_section_shares s JOIN users u ON u.id=s.viewer_user_id WHERE s.owner_user_id=$1 AND s.viewer_user_id=$2 AND s.sphere='wishlist' AND s.section IN ($3,'wishlist')`,[wish.user_id,viewerId,wish.space || "products"]);
    if (grant.rows.some(row => canBusinessAccessSection(row,"wishlist",row.section) && (row.seller_space == null || row.seller_space === (wish.space || "products")))) return true;
  }
  if (wish.privacy === "private") return false;

  const linkedLists = await runQuery(
    `SELECT l.privacy,l.share_token FROM wishlist_wishes ww
     JOIN wishlists l ON l.id=ww.wishlist_id WHERE ww.wish_id=$1`,
    [wish.id],
  );
  if (linkedLists.rows.some((list) => list.privacy === "private")) return false;
  if (!linkedLists.rowCount) return true;
  if (linkedLists.rows.some((list) => list.privacy === "public")) return true;
  if (shareToken && linkedLists.rows.some((list) => list.privacy === "link" && list.share_token === shareToken)) return true;
  if (!linkedLists.rows.some((list) => list.privacy === "followers")) return false;

  const follows = await runQuery(
    "SELECT 1 FROM follows WHERE follower_id=$1 AND following_id=$2",
    [viewerId, wish.user_id],
  );
  return Boolean(follows.rowCount);
}

async function resolveCatalogActionItem(itemId, client = null) {
  const runQuery = client ? client.query.bind(client) : query;
  const externalReference = externalCatalogReference(itemId);
  if (externalReference) {
    const result = await runQuery(
      `SELECT * FROM external_catalog_items
       WHERE source=$1 AND external_id=$2 AND active=TRUE`,
      [externalReference.source, externalReference.externalId],
    );
    const item = result.rowCount ? externalCatalogItemFromRow(result.rows[0])
      : externalReference.source === "ohmywishes" ? await resolveOhMyWishesItem(externalReference.externalId) : null;
    return item ? { kind: "external", item, sourceWishId: null } : null;
  }

  const result = await runQuery(
    `SELECT w.*
     FROM wishes w
     LEFT JOIN (
       SELECT ww.wish_id,
              MAX(CASE WHEN l.privacy='private' THEN 1 ELSE 0 END) AS has_private,
              MAX(CASE WHEN l.privacy='public' THEN 1 ELSE 0 END) AS has_public
       FROM wishlist_wishes ww
       JOIN wishlists l ON l.id=ww.wishlist_id
       GROUP BY ww.wish_id
     ) visibility ON visibility.wish_id=w.id
     WHERE w.id=$1
       AND w.status='active'
       AND w.privacy <> 'private'
       AND (w.catalog_item_key IS NULL OR w.catalog_item_key NOT LIKE 'external:%')
       AND COALESCE(visibility.has_private,0)=0
       AND (visibility.wish_id IS NULL OR visibility.has_public=1)`,
    [itemId],
  );
  if (result.rowCount) return { kind: "native", item: result.rows[0], sourceWishId: result.rows[0].id };
  const preserved = await runQuery("SELECT snapshot FROM catalog_preserved_items WHERE id=$1", [itemId]);
  return preserved.rowCount ? { kind: "native", item: preserved.rows[0].snapshot, sourceWishId: null } : null;
}

async function decorateCatalogItems(items, userId, space) {
  if (!items.length) return items;
  const itemKeys = [...new Set(items.map(catalogActionKey))];
  const itemSpaces = [...new Set(items.map((item) => item.space || space || "products"))];
  const [likes, ownedWishes] = await Promise.all([
    query(
      `SELECT item_key,COUNT(*)::int AS like_count,
              SUM(CASE WHEN user_id=$2 THEN 1 ELSE 0 END)::int AS liked_by_me
       FROM catalog_item_likes
       WHERE item_key=ANY($1::text[])
       GROUP BY item_key`,
      [itemKeys, userId],
    ),
    query(
      `SELECT * FROM wishes
       WHERE user_id=$1 AND status='active' AND COALESCE(space,'products')=ANY($2::text[])
       ORDER BY created_at DESC,id`,
      [userId, itemSpaces],
    ),
  ]);
  const likeStateByKey = new Map(likes.rows.map((row) => [row.item_key, {
    likeCount: Number(row.like_count) || 0,
    likedByMe: Number(row.liked_by_me) > 0,
  }]));
  const ownedByCatalogKey = new Map();
  const ownedByIdentityKey = new Map();
  const ownedByCanonicalUrl = new Map();
  for (const wish of ownedWishes.rows) {
    if (wish.catalog_item_key && !ownedByCatalogKey.has(wish.catalog_item_key)) {
      ownedByCatalogKey.set(wish.catalog_item_key, wish.id);
    }
    const identityKey = catalogIdentityKey(wish);
    if (!ownedByIdentityKey.has(identityKey)) ownedByIdentityKey.set(identityKey, wish.id);
    const canonicalUrl = canonicalCatalogUrl(wish.url);
    if (canonicalUrl && !ownedByCanonicalUrl.has(canonicalUrl)) ownedByCanonicalUrl.set(canonicalUrl, wish.id);
  }

  return items.map((item) => {
    const itemKey = catalogActionKey(item);
    const likeState = likeStateByKey.get(itemKey) || { likeCount: 0, likedByMe: false };
    const externalReference = externalCatalogReference(item.id);
    const addedWishId = ownedByCatalogKey.get(itemKey)
      || (externalReference
        ? ownedByCanonicalUrl.get(canonicalCatalogUrl(item.url))
        : ownedByIdentityKey.get(catalogIdentityKey(item)))
      || null;
    return {
      ...item,
      ...likeState,
      addedByMe: Boolean(addedWishId),
      addedWishId,
    };
  });
}

async function runWishGroupTransaction(listId, callback) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await withMutationLock(`wish-group-list:${listId}`, () => transaction(callback));
    } catch (error) {
      if (["40P01", "40001"].includes(error?.code) && attempt < 2) continue;
      if (error?.code === "23505") return { status: 409, error: "Желание уже в группе" };
      throw error;
    }
  }
  throw new Error("Не удалось завершить операцию с группой");
}

async function getVisibleWishGroups(userId, lists, wishes) {
  const allowedLists = new Set(lists.map((list) => list.id));
  const allowedWishes = new Set(wishes.map((wish) => wish.id));
  const result = await query(
    `SELECT g.id,g.wishlist_id,g.space,g.title,m.wish_id
     FROM wish_groups g JOIN wishlists l ON l.id=g.wishlist_id
     JOIN wish_group_members m ON m.group_id=g.id
     WHERE l.user_id=$1 ORDER BY g.created_at,m.wish_id`, [userId],
  );
  const groups = new Map();
  for (const row of result.rows) {
    if (!allowedLists.has(row.wishlist_id) || !allowedWishes.has(row.wish_id)) continue;
    if (!groups.has(row.id)) groups.set(row.id, { id: row.id, listId: row.wishlist_id, space: row.space, title: row.title, wishIds: [] });
    groups.get(row.id).wishIds.push(row.wish_id);
  }
  return [...groups.values()];
}

app.get("/api/profile/:username", asyncRoute(async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  res.vary("Cookie");
  const found = await findProfileForAddress(query, req.params.username);
  if (!found.rowCount) return res.status(404).json({ error: "Профиль не найден" });
  const owner = found.rows[0];
  const isOwner = req.user?.id === owner.id;
  const wishlistGrant = !isOwner && req.user?.account_type === "business"
    ? await query(
      `SELECT section FROM sphere_section_shares
       WHERE owner_user_id=$1 AND viewer_user_id=$2 AND sphere='wishlist'`,
      [owner.id, req.user.id],
    )
    : { rows: [] };
  const eligibleGrants = wishlistGrant.rows.filter((row) => canBusinessAccessSection(req.user, "wishlist", row.section));
  const { full, spaces } = wishlistProfileGrant(eligibleGrants);
  const fixedSellerSpace = req.user?.seller_space;
  const grantedSpaces = full && fixedSellerSpace ? [fixedSellerSpace] : spaces;
  const hasWishlistAccess = full || grantedSpaces.length > 0;
  const canViewFullWishlist = isOwner || (full && !fixedSellerSpace);
  const follows = req.user ? await query("SELECT 1 FROM follows WHERE follower_id=$1 AND following_id=$2", [req.user.id, owner.id]) : { rowCount: 0 };
  const follower = Boolean(follows.rowCount);
  const allLists = await getLists(owner.id);
  const lists = allLists.filter((list) => canViewFullWishlist || grantedSpaces.includes(list.space) || list.privacy === "public" || (list.privacy === "followers" && follower));
  const allowedIds = new Set(lists.map((list) => list.id));
  const wishes = (await getWishes(owner.id, req.user?.id, canViewFullWishlist, grantedSpaces))
    .filter((wish) => isOwner || ["active", "fulfilled", "sold"].includes(wish.status))
    .filter((wish) => canViewFullWishlist || wish.listIds.length === 0 || wish.listIds.some((id) => allowedIds.has(id)))
    .map((wish) => isOwner ? wish : { ...wish, listIds: wish.listIds.filter((id) => allowedIds.has(id)) });
  const stats = await Promise.all([
    query("SELECT COUNT(*) AS count FROM follows WHERE following_id=$1", [owner.id]),
    query("SELECT COUNT(*) AS count FROM follows WHERE follower_id=$1", [owner.id]),
  ]);
  const canSendWishlistOffer = !isOwner && owner.account_type === "personal" &&
    req.user?.account_type === "business" && req.user.business_category === "seller" &&
    Boolean((await query(`SELECT 1 FROM sphere_section_shares WHERE owner_user_id=$1 AND viewer_user_id=$2 AND ${brandOfferScope}`,
      [owner.id, req.user.id])).rowCount);
  const visibleLists = lists.map((list) => {
    const { shareToken: _shareToken, ...publicList } = list;
    return {
      ...(isOwner ? list : publicList),
      wishCount: wishes.filter((wish) => wish.listIds.includes(list.id)).length,
    };
  });
  const { addresses } = await profileDirectory(query);
  res.json({
    profile: { ...shareUser(owner, addresses), bio: owner.bio, birthday: owner.birthday, wishlistLinks: externalWishlistLinks(owner.wishlist_links) }, lists: visibleLists, wishes,
    ...(isOwner ? { sharedWishes: await getSharedWishes(owner.id) } : {}),
    groups: await getVisibleWishGroups(owner.id, visibleLists, wishes),
    isOwner, isFollowing: follower, hasWishlistAccess, ...(canSendWishlistOffer && { canSendWishlistOffer: true }),
    followersCount: Number(stats[0].rows[0].count), followingCount: Number(stats[1].rows[0].count),
  });
}));

app.post("/api/profile/:username/follow", requireAuth, asyncRoute(async (req, res) => {
  const intent = req.body?.following;
  if (intent !== undefined && typeof intent !== "boolean") return res.status(400).json({ error: "Укажите состояние подписки" });
  const found = await findProfileForAddress(query, req.params.username);
  if (!found.rowCount) return res.status(404).json({ error: "Профиль не найден" });
  const target = found.rows[0];
  if (target.id === req.user.id) return res.status(400).json({ error: "На себя уже можно положиться" });
  const following = await withMutationLock(`actor:${req.user.id}`, () => transaction(async (client) => {
    await client.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [req.user.id]);
    const existing = await client.query(
      "SELECT 1 FROM follows WHERE follower_id=$1 AND following_id=$2 FOR UPDATE",
      [req.user.id, target.id],
    );
    const isFollowing = Boolean(existing.rowCount);
    if (intent === isFollowing) return isFollowing;
    if (isFollowing) {
      await client.query("DELETE FROM follows WHERE follower_id=$1 AND following_id=$2", [req.user.id, target.id]);
      await client.query(
        `DELETE FROM reservations
         WHERE user_id=$1 AND wish_id IN (SELECT id FROM wishes WHERE user_id=$2)`,
        [req.user.id, target.id],
      );
      return false;
    }
    await client.query("INSERT INTO follows (follower_id,following_id) VALUES ($1,$2)", [req.user.id, target.id]);
    return true;
  }));
  res.json({ following });
}));

async function contactOverrides(userId, contactId = "") {
  const params = contactId ? [userId, contactId] : [userId];
  const result = await query(
    `SELECT contact_id AS "contactId",name,company,role,category,status,avatar_url AS "avatarUrl",
            links_json AS "linksJson",notes,deleted_at AS "deletedAt",updated_at AS "updatedAt"
     FROM contact_overrides
     WHERE user_id=$1${contactId ? " AND contact_id=$2" : ""}
     ORDER BY source_order ASC NULLS FIRST,updated_at DESC,contact_id`,
    params,
  );
  return result.rows;
}

async function contactFavoriteIds(userId, contactId = "") {
  const params = contactId ? [userId, contactId] : [userId];
  const result = await query(
    `SELECT contact_id AS "contactId"
     FROM contact_favorites
     WHERE user_id=$1${contactId ? " AND contact_id=$2" : ""}
     ORDER BY created_at DESC`,
    params,
  );
  return result.rows.map((row) => row.contactId);
}

async function contactForUser(userId, contactId) {
  const [[override], favoriteIds] = await Promise.all([
    contactOverrides(userId, contactId),
    contactFavoriteIds(userId, contactId),
  ]);
  if (override?.deletedAt) return null;
  const contact = contactFromOverride(override);
  if (!contact) return null;
  return { ...contact, favorite: favoriteIds.includes(contactId) };
}

const educationGroupedSections = {
  conferences: {
    section: "conferences",
    apiBase: "/api/education/conferences",
    table: "education_conferences",
    itemLabel: "Конференция",
    listError: "Список конференций не найден",
  },
  coaching: {
    section: "coaching",
    apiBase: "/api/education/coaching-sessions",
    table: "education_coaching_sessions",
    itemLabel: "Коучинг-сессия",
    listError: "Список коучинг-сессий не найден",
  },
};

async function educationListsForUser(userId, section) {
  const result = await query(
    `SELECT id,section,title,description,sort_order,created_at,updated_at
     FROM education_lists
     WHERE user_id=$1 AND section=$2
     ORDER BY sort_order,created_at,id`,
    [userId, section],
  );
  return result.rows.map(mapEducationList);
}

async function educationListBelongsToUser(listId, userId, section) {
  if (!listId) return true;
  const result = await query(
    "SELECT 1 FROM education_lists WHERE id=$1 AND user_id=$2 AND section=$3",
    [listId, userId, section],
  );
  return result.rowCount > 0;
}

async function educationCourseGroupsForUser(userId) {
  const result = await query(
    `SELECT g.id,g.list_id,g.title,g.created_at,g.updated_at,m.course_id
     FROM education_course_groups g
     LEFT JOIN education_course_group_members m ON m.group_id=g.id
     WHERE g.user_id=$1
     ORDER BY g.created_at,g.id,m.sort_order,m.course_id`,
    [userId],
  );
  return mapEducationCourseGroups(result.rows);
}

async function educationItemGroupsForUser(userId, section) {
  const result = await query(
    `SELECT g.id,g.list_id,g.title,g.created_at,g.updated_at,m.item_id
     FROM education_item_groups g
     LEFT JOIN education_item_group_members m ON m.group_id=g.id AND m.section=g.section
     WHERE g.user_id=$1 AND g.section=$2
     ORDER BY g.created_at,g.id,m.sort_order,m.item_id`,
    [userId, section],
  );
  return mapEducationItemGroups(result.rows);
}

async function detachEducationItemFromGroup(client, section, itemId, userId) {
  const membership = await client.query(
    `SELECT g.id
     FROM education_item_group_members m
     JOIN education_item_groups g ON g.id=m.group_id AND g.section=m.section
     WHERE m.section=$1 AND m.item_id=$2 AND g.user_id=$3
     FOR UPDATE OF g`,
    [section, itemId, userId],
  );
  if (!membership.rowCount) return null;
  const groupId = membership.rows[0].id;
  await client.query(
    "DELETE FROM education_item_group_members WHERE group_id=$1 AND section=$2 AND item_id=$3",
    [groupId, section, itemId],
  );
  const remaining = await client.query(
    "SELECT item_id FROM education_item_group_members WHERE group_id=$1 AND section=$2 ORDER BY sort_order,item_id",
    [groupId, section],
  );
  const dissolved = remaining.rowCount < 2;
  if (dissolved) await client.query("DELETE FROM education_item_groups WHERE id=$1", [groupId]);
  return { groupId, dissolved, itemIds: dissolved ? [] : remaining.rows.map((row) => row.item_id) };
}

async function detachCourseFromEducationGroup(client, courseId, userId) {
  const membership = await client.query(
    `SELECT g.id
     FROM education_course_group_members m
     JOIN education_course_groups g ON g.id=m.group_id
     WHERE m.course_id=$1 AND g.user_id=$2
     FOR UPDATE OF g`,
    [courseId, userId],
  );
  if (!membership.rowCount) return null;
  const groupId = membership.rows[0].id;
  await client.query(
    "DELETE FROM education_course_group_members WHERE group_id=$1 AND course_id=$2",
    [groupId, courseId],
  );
  const remaining = await client.query(
    "SELECT course_id FROM education_course_group_members WHERE group_id=$1 ORDER BY sort_order,course_id",
    [groupId],
  );
  const dissolved = remaining.rowCount < 2;
  if (dissolved) await client.query("DELETE FROM education_course_groups WHERE id=$1", [groupId]);
  return { groupId, dissolved, courseIds: dissolved ? [] : remaining.rows.map((row) => row.course_id) };
}

function pdfUploadFilename(req, fallback = "Отчёт") {
  const encoded = String(req.get("X-File-Name") || "").slice(0, 1_000);
  let decoded = encoded;
  try {
    decoded = decodeURIComponent(encoded);
  } catch {
    decoded = "";
  }
  const basename = decoded.replaceAll("\\", "/").split("/").pop() || `${fallback}.pdf`;
  const cleaned = basename.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 240);
  return cleaned.toLocaleLowerCase("ru-RU").endsWith(".pdf") ? cleaned : `${cleaned || fallback}.pdf`;
}

function parseStoredJson(value, fallback = null) {
  try {
    return typeof value === "string" ? JSON.parse(value) : value;
  } catch {
    return fallback;
  }
}

function withSphereOwnerQuery(url, ownerUsername = "") {
  if (!url || !ownerUsername) return url;
  const separator = url.includes("?") ? "&" : "?";
  return `${url}${separator}owner=${encodeURIComponent(ownerUsername)}`;
}

async function identityReportPayload(userId, section, client = null, ownerUsername = "") {
  const execute = client ? client.query.bind(client) : query;
  const [stateResult, filesResult] = await Promise.all([
    execute(
      "SELECT status,report_json,updated_at FROM identity_generated_reports WHERE user_id=$1 AND section=$2",
      [userId, section],
    ),
    execute(
      `SELECT id,filename,size_bytes,created_at
       FROM identity_report_uploads
       WHERE user_id=$1 AND section=$2
       ORDER BY created_at,id`,
      [userId, section],
    ),
  ]);
  const files = filesResult.rows.map((row) => ({
    id: row.id,
    filename: row.filename,
    sizeBytes: Number(row.size_bytes),
    uploadedAt: row.created_at,
    pdfUrl: withSphereOwnerQuery(`/api/identity/reports/${section}/files/${row.id}/pdf`, ownerUsername),
  }));
  if (!stateResult.rowCount) return { mode: "default", report: null, files, updatedAt: null };
  const state = stateResult.rows[0];
  if (state.status === "empty") return { mode: "empty", report: null, title: parseStoredJson(state.report_json)?.title || "", files: [], updatedAt: state.updated_at };
  const report = identityReportForDisplay(section, parseStoredJson(state.report_json));
  if (!report) throw new Error("Сохранённый отчёт повреждён");
  const legacyDocuments = (report.documents || []).filter((document) => !document.rawLines || document.layout?.version !== IDENTITY_PDF_LAYOUT_VERSION);
  if (legacyDocuments.length) {
    const originals = await execute(
      `SELECT id,filename,pdf_data,created_at FROM identity_report_uploads
       WHERE user_id=$1 AND section=$2 AND id = ANY($3::text[])`,
      [userId, section, legacyDocuments.map((document) => document.id)],
    );
    const byId = new Map(originals.rows.map((row) => [row.id, row]));
    report.documents = await Promise.all((report.documents || []).map(async (document) => {
      if (document.rawLines && document.layout?.version === IDENTITY_PDF_LAYOUT_VERSION) return document;
      const original = byId.get(document.id);
      if (!original) return document;
      const parsed = await parseIdentityPdf(original.pdf_data, {
        section, id: original.id, filename: original.filename, uploadedAt: original.created_at,
      });
      return { ...document, rawLines: parsed.rawLines, layout: parsed.layout };
    }));
  }
  return { mode: "generated", report, title: report.title, files, updatedAt: state.updated_at };
}

function mapUploadedLabReport(row, ownerUsername = "") {
  const report = typeof row.report_json === "string" ? JSON.parse(row.report_json) : row.report_json;
  return {
    ...report,
    source: {
      uploadId: row.id,
      uploaded: true,
      filename: row.filename,
      uploadedAt: row.created_at,
      pdfUrl: withSphereOwnerQuery(`/api/health/lab-results/uploads/${row.id}/pdf`, ownerUsername),
    },
  };
}

async function uploadedLabReports(userId, ownerUsername = "", client = null) {
  const execute = client ? client.query.bind(client) : query;
  const result = await execute(
    `SELECT id,filename,report_json,created_at
     FROM lab_report_uploads
     WHERE user_id=$1
     ORDER BY created_at DESC`,
    [userId],
  );
  return result.rows.map((row) => mapUploadedLabReport(row, ownerUsername));
}

function labReportKey(report) {
  const date = String(report?.date || "").trim();
  return date ? `date:${date}` : `id:${String(report?.id || "").trim()}`;
}

async function deletedLabReportKeys(userId, client = null) {
  const execute = client ? client.query.bind(client) : query;
  const result = await execute(
    "SELECT report_key FROM lab_report_deletions WHERE user_id=$1",
    [userId],
  );
  return new Set(result.rows.map((row) => row.report_key));
}

function labReportDateAliases(reports) {
  const aliases = new Set();
  for (const report of reports) {
    const date = String(report?.date || "").trim();
    if (!date) continue;
    aliases.add(date);
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    if (!match) continue;
    const [, year, month, day] = match;
    aliases.add(`${day}.${month}.${year}`);
    aliases.add(`${day}.${month}.${year.slice(-2)}`);
  }
  return aliases;
}

async function lockLabResultsMutation(client, userId) {
  if (isMemoryDatabase) return;
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
    [`lab-results:${userId}`],
  );
}

async function labResultsPayload(userId, ownerUsername = "", client = null) {
  const [uploadedReports, deletedKeys, stored] = await Promise.all([
    uploadedLabReports(userId, ownerUsername, client),
    deletedLabReportKeys(userId, client),
    (client ? client.query.bind(client) : query)("SELECT content_json FROM health_lab_content WHERE user_id=$1", [userId]),
  ]);
  const content = stored.rowCount ? JSON.parse(stored.rows[0].content_json) : { reports: [], trends: [], attentionItems: [] };
  const reports = mergeLabReportsByDate([...uploadedReports, ...content.reports])
    .filter((report) => !deletedKeys.has(labReportKey(report)));
  const visibleDates = labReportDateAliases(reports);
  return {
    reports,
    trends: content.trends
      .map((trend) => ({ ...trend, points: trend.points.filter((point) => visibleDates.has(point.date)) }))
      .filter((trend) => trend.points.length),
    attentionItems: content.attentionItems.filter((item) => visibleDates.has(item.date)),
  };
}

function registerEducationItemGroupRoutes(config) {
  app.post(`${config.apiBase}/groups`, requireAuth, requirePrivateSphereOwner, asyncRoute(async (req, res) => {
    const parsed = educationItemGroupCreateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Выберите два разных элемента" });
    const listId = parsed.data.listId || null;
    if (!(await educationListBelongsToUser(listId, req.user.id, config.section))) {
      return res.status(400).json({ error: config.listError });
    }
    const outcome = await withMutationLock(`education-${config.section}-groups:${req.user.id}`, () => transaction(async (client) => {
      const items = await client.query(
        `SELECT id FROM ${config.table}
         WHERE user_id=$1 AND list_id IS NOT DISTINCT FROM $2 AND id IN ($3,$4)
         ORDER BY id FOR UPDATE`,
        [req.user.id, listId, ...parsed.data.itemIds],
      );
      if (items.rowCount !== 2) return { status: 404, error: "Один из элементов не найден в этом списке" };
      const occupied = await client.query(
        "SELECT item_id FROM education_item_group_members WHERE section=$1 AND item_id IN ($2,$3)",
        [config.section, ...parsed.data.itemIds],
      );
      if (occupied.rowCount) return { status: 409, error: "Один из элементов уже находится в группе" };
      const group = { id: randomUUID(), listId, title: "Группа", itemIds: parsed.data.itemIds };
      const created = await client.query(
        `INSERT INTO education_item_groups (id,user_id,section,list_id,title)
         VALUES ($1,$2,$3,$4,$5)
         RETURNING created_at,updated_at`,
        [group.id, req.user.id, config.section, group.listId, group.title],
      );
      await client.query(
        `INSERT INTO education_item_group_members (group_id,section,item_id,sort_order)
         VALUES ($1,$2,$3,0),($1,$2,$4,1)`,
        [group.id, config.section, ...group.itemIds],
      );
      return { group: { ...group, createdAt: created.rows[0].created_at, updatedAt: created.rows[0].updated_at } };
    }));
    if (outcome.error) return res.status(outcome.status).json({ error: outcome.error });
    res.set("Cache-Control", "private, no-store");
    return res.status(201).json(outcome);
  }));

  app.post(`${config.apiBase}/groups/:groupId/items`, requireAuth, requirePrivateSphereOwner, asyncRoute(async (req, res) => {
    const parsed = educationItemGroupAddSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: `${config.itemLabel} не выбрана` });
    const outcome = await withMutationLock(`education-${config.section}-groups:${req.user.id}`, () => transaction(async (client) => {
      const group = await client.query(
        `SELECT id,list_id,title,created_at,updated_at FROM education_item_groups
         WHERE id=$1 AND user_id=$2 AND section=$3 FOR UPDATE`,
        [req.params.groupId, req.user.id, config.section],
      );
      if (!group.rowCount) return { status: 404, error: "Группа не найдена" };
      const item = await client.query(
        `SELECT id FROM ${config.table} WHERE id=$1 AND user_id=$2 AND list_id IS NOT DISTINCT FROM $3 FOR UPDATE`,
        [parsed.data.itemId, req.user.id, group.rows[0].list_id],
      );
      if (!item.rowCount) return { status: 404, error: `${config.itemLabel} не найдена в списке группы` };
      const inserted = await client.query(
        `INSERT INTO education_item_group_members (group_id,section,item_id,sort_order)
         SELECT $1,$2,$3,COALESCE(MAX(sort_order),-1)+1
         FROM education_item_group_members WHERE group_id=$1 AND section=$2
         ON CONFLICT (section,item_id) DO NOTHING
         RETURNING item_id`,
        [req.params.groupId, config.section, parsed.data.itemId],
      );
      if (!inserted.rowCount) return { status: 409, error: `${config.itemLabel} уже находится в группе` };
      const members = await client.query(
        "SELECT item_id FROM education_item_group_members WHERE group_id=$1 AND section=$2 ORDER BY sort_order,item_id",
        [req.params.groupId, config.section],
      );
      const row = group.rows[0];
      return { group: { id: row.id, listId: row.list_id || null, title: row.title, itemIds: members.rows.map((member) => member.item_id), createdAt: row.created_at, updatedAt: row.updated_at } };
    }));
    if (outcome.error) return res.status(outcome.status).json({ error: outcome.error });
    res.set("Cache-Control", "private, no-store");
    return res.status(201).json(outcome);
  }));

  app.delete(`${config.apiBase}/groups/:groupId/items/:itemId`, requireAuth, requirePrivateSphereOwner, asyncRoute(async (req, res) => {
    const outcome = await withMutationLock(`education-${config.section}-groups:${req.user.id}`, () => transaction(async (client) => {
      const group = await client.query(
        "SELECT id FROM education_item_groups WHERE id=$1 AND user_id=$2 AND section=$3 FOR UPDATE",
        [req.params.groupId, req.user.id, config.section],
      );
      if (!group.rowCount) return { status: 404, error: "Группа не найдена" };
      const removed = await client.query(
        "DELETE FROM education_item_group_members WHERE group_id=$1 AND section=$2 AND item_id=$3 RETURNING item_id",
        [req.params.groupId, config.section, req.params.itemId],
      );
      if (!removed.rowCount) return { status: 404, error: `${config.itemLabel} не найдена в группе` };
      const remaining = await client.query(
        "SELECT item_id FROM education_item_group_members WHERE group_id=$1 AND section=$2 ORDER BY sort_order,item_id",
        [req.params.groupId, config.section],
      );
      const dissolved = remaining.rowCount < 2;
      if (dissolved) await client.query("DELETE FROM education_item_groups WHERE id=$1", [req.params.groupId]);
      return { groupId: req.params.groupId, itemId: req.params.itemId, dissolved, itemIds: dissolved ? [] : remaining.rows.map((row) => row.item_id) };
    }));
    if (outcome.error) return res.status(outcome.status).json({ error: outcome.error });
    res.set("Cache-Control", "private, no-store");
    return res.json(outcome);
  }));

  app.patch(`${config.apiBase}/groups/:groupId`, requireAuth, requirePrivateSphereOwner, asyncRoute(async (req, res) => {
    const parsed = courseGroupPatchSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Проверьте название группы" });
    const result = await query(
      `UPDATE education_item_groups SET title=$1,updated_at=CURRENT_TIMESTAMP
       WHERE id=$2 AND user_id=$3 AND section=$4 RETURNING id,title,updated_at`,
      [parsed.data.title, req.params.groupId, req.user.id, config.section],
    );
    if (!result.rowCount) return res.status(404).json({ error: "Группа не найдена" });
    res.set("Cache-Control", "private, no-store");
    return res.json({ group: { id: result.rows[0].id, title: result.rows[0].title, updatedAt: result.rows[0].updated_at } });
  }));

  app.patch(`${config.apiBase}/groups/:groupId/list`, requireAuth, requirePrivateSphereOwner, asyncRoute(async (req, res) => {
    const parsed = courseGroupMoveSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Выберите список для группы" });
    const listId = parsed.data.listId || null;
    if (!(await educationListBelongsToUser(listId, req.user.id, config.section))) {
      return res.status(400).json({ error: config.listError });
    }
    const outcome = await withMutationLock(`education-${config.section}-groups:${req.user.id}`, () => transaction(async (client) => {
      const group = await client.query(
        `SELECT id,list_id,title,created_at FROM education_item_groups
         WHERE id=$1 AND user_id=$2 AND section=$3 FOR UPDATE`,
        [req.params.groupId, req.user.id, config.section],
      );
      if (!group.rowCount) return { status: 404, error: "Группа не найдена" };
      const members = await client.query(
        "SELECT item_id FROM education_item_group_members WHERE group_id=$1 AND section=$2 ORDER BY sort_order,item_id",
        [req.params.groupId, config.section],
      );
      const maxOrder = await client.query(
        `SELECT COALESCE(MAX(sort_order),-1) AS value FROM ${config.table} WHERE user_id=$1 AND list_id IS NOT DISTINCT FROM $2`,
        [req.user.id, listId],
      );
      const startOrder = Number(maxOrder.rows[0].value) + 1;
      for (const [index, member] of members.rows.entries()) {
        await client.query(
          `UPDATE ${config.table} SET list_id=$1,sort_order=$2,updated_at=CURRENT_TIMESTAMP WHERE id=$3 AND user_id=$4`,
          [listId, startOrder + index, member.item_id, req.user.id],
        );
      }
      const updated = await client.query(
        `UPDATE education_item_groups SET list_id=$1,updated_at=CURRENT_TIMESTAMP
         WHERE id=$2 RETURNING updated_at`,
        [listId, req.params.groupId],
      );
      const row = group.rows[0];
      return { group: { id: row.id, listId, title: row.title, itemIds: members.rows.map((member) => member.item_id), createdAt: row.created_at, updatedAt: updated.rows[0].updated_at } };
    }));
    if (outcome.error) return res.status(outcome.status).json({ error: outcome.error });
    res.set("Cache-Control", "private, no-store");
    return res.json(outcome);
  }));

  app.delete(`${config.apiBase}/groups/:groupId`, requireAuth, requirePrivateSphereOwner, asyncRoute(async (req, res) => {
    const result = await query(
      "DELETE FROM education_item_groups WHERE id=$1 AND user_id=$2 AND section=$3 RETURNING id",
      [req.params.groupId, req.user.id, config.section],
    );
    if (!result.rowCount) return res.status(404).json({ error: "Группа не найдена" });
    res.set("Cache-Control", "private, no-store");
    return res.json({ ok: true, groupId: result.rows[0].id });
  }));
}

Object.values(educationGroupedSections).forEach(registerEducationItemGroupRoutes);

app.get("/api/people", asyncRoute(async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  res.vary("Cookie");
  const search = String(req.query.search || "").trim().slice(0, 80);
  const scope = String(req.query.scope || "discover");
  if (!["discover", "subscriptions", "followers"].includes(scope)) {
    return res.status(400).json({ error: "Неизвестный раздел друзей" });
  }
  if (scope !== "discover" && !req.user) {
    return res.status(401).json({ error: "Войдите, чтобы увидеть друзей" });
  }
  const pattern = `%${search.toLowerCase()}%`;
  let result;
  if (scope === "subscriptions") {
    result = await query(
      `SELECT u.id,u.username,u.name,u.bio,u.avatar_url,u.birthday${moodColumns()}
       FROM follows f JOIN users u ON u.id=f.following_id
       WHERE f.follower_id=$2 AND (LOWER(u.name) LIKE $1 OR LOWER(u.username) LIKE $1)
       ORDER BY f.created_at DESC LIMIT 48`,
      [pattern, req.user.id],
    );
  } else if (scope === "followers") {
    result = await query(
      `SELECT u.id,u.username,u.name,u.bio,u.avatar_url,u.birthday${moodColumns()}
       FROM follows f JOIN users u ON u.id=f.follower_id
       WHERE f.following_id=$2 AND (LOWER(u.name) LIKE $1 OR LOWER(u.username) LIKE $1)
       ORDER BY f.created_at DESC LIMIT 48`,
      [pattern, req.user.id],
    );
  } else {
    result = await query(
      `SELECT u.id,u.username,u.name,u.bio,u.avatar_url,u.birthday${moodColumns()}
       FROM users u
       WHERE (LOWER(u.name) LIKE $1 OR LOWER(u.username) LIKE $1)
         AND ($2::text IS NULL OR u.id<>$2)
       ORDER BY CASE WHEN u.username=$3 THEN 0 ELSE 1 END,u.created_at DESC LIMIT 48`,
      [pattern, req.user?.id || null, search.toLowerCase()],
    );
  }
  const relationships = new Map(result.rows.map((row) => [row.id, { isFollowing: false, isFollower: false }]));
  if (req.user && result.rows.length) {
    const idPlaceholders = result.rows.map((_, index) => `$${index + 2}`).join(",");
    const relationRows = await query(
      `SELECT follower_id,following_id FROM follows
       WHERE (follower_id=$1 AND following_id IN (${idPlaceholders}))
          OR (following_id=$1 AND follower_id IN (${idPlaceholders}))`,
      [req.user.id, ...result.rows.map((row) => row.id)],
    );
    for (const relation of relationRows.rows) {
      const personId = relation.follower_id === req.user.id ? relation.following_id : relation.follower_id;
      const flags = relationships.get(personId);
      if (!flags) continue;
      if (relation.follower_id === req.user.id) flags.isFollowing = true;
      if (relation.following_id === req.user.id) flags.isFollower = true;
    }
  }

  const countParameters = result.rows.flatMap((row) => [row.id, relationships.get(row.id)?.isFollowing || false]);
  const countRows = result.rows.map((_, index) => (
    `SELECT $${index * 2 + 1}::text AS user_id,$${index * 2 + 2}::boolean AS can_view_followers`
  )).join(" UNION ALL ");
  const wishCounts = new Map();
  if (countRows) {
    const wishCountRows = await query(
      `WITH visible_users AS (${countRows})
       SELECT vu.user_id,COUNT(DISTINCT w.id) AS count
       FROM visible_users vu
       JOIN wishes w ON w.user_id=vu.user_id
       LEFT JOIN wishlist_wishes ww ON ww.wish_id=w.id
       LEFT JOIN wishlists l ON l.id=ww.wishlist_id
       WHERE w.status IN ('active','fulfilled','sold') AND w.privacy<>'private'
         AND w.id NOT IN (
           SELECT secret_ww.wish_id FROM wishlist_wishes secret_ww
           JOIN wishlists secret_list ON secret_list.id=secret_ww.wishlist_id
           WHERE secret_list.privacy='private'
         )
         AND (ww.wish_id IS NULL OR l.privacy='public' OR (vu.can_view_followers AND l.privacy='followers'))
       GROUP BY vu.user_id`,
      countParameters,
    );
    for (const row of wishCountRows.rows) wishCounts.set(row.user_id, Number(row.count));
  }

  const { addresses } = await profileDirectory(query);
  const people = result.rows.map((row) => {
    const relationship = relationships.get(row.id);
    return {
      id: row.id,
      username: row.username,
      profileSlug: addresses.get(row.id),
      name: row.name,
      bio: row.bio,
      avatarUrl: row.avatar_url,
      birthday: row.birthday,
      publicMood: publicMood(row),
      wishCount: wishCounts.get(row.id) || 0,
      isFollowing: relationship?.isFollowing || false,
      isFollower: relationship?.isFollower || false,
    };
  });
  people.sort(scope === "discover"
    ? (a, b) => b.wishCount - a.wishCount || a.name.localeCompare(b.name, "ru")
    : (a, b) => a.name.localeCompare(b.name, "ru"));
  res.json({ people, scope });
}));

// In split deployments legacy HTTP clients reach sphere APIs through Caddy.
const splitPlatform = !sphereApplication && Boolean(process.env.ROLLAPP_CADDY_APPLICATIONS);
const servesSphere = id => sphereApplication ? applicationId === id : !splitPlatform || id === "wishlist";
if (splitPlatform) {
  // MCP invokes its authenticated Wishlist tools via loopback from this process.
  // External requests for any sphere-owned route are dispatched by the edge.
  app.use("/api", (req, res, next) => {
    const owner = sphereApiOwner(`/api${req.path}`);
    if (!owner || (owner === "wishlist" && mcpHttp.internalSessionHashes(req))) return next();
    res.status(404).json({ error: "Маршрут API не найден" });
  });
}

if (servesSphere("identity")) {
  const { registerIdentityRoutes } = await import("./modules/identity/identity.js");
  registerIdentityRoutes(app, {
    asyncRoute, identityReportPayload, labPdfUploadBody, labPdfUploadRateLimit,
    lockCustomIdentityReport, parseStoredJson, pdfUploadFilename, requireAuth,
    requirePrivateSphereOwner, requireSphereReadAccess,
  });
}
if (servesSphere("health")) {
  const { registerHealthRoutes } = await import("./modules/health/health.js");
  registerHealthRoutes(app, {
    asyncRoute, educationItemListMoveSchema, educationListBelongsToUser, educationListIdSchema,
    educationListsForUser, formatEventDate, labPdfUploadBody, labPdfUploadRateLimit,
    labReportKey, labResultsPayload, lockLabResultsMutation, mapUploadedLabReport,
    optionalEducationTimeSchema, pdfUploadFilename, requireAuth, requirePrivateSphereOwner,
    requireSphereReadAccess, uploadedLabReports, withMutationLock,
  });
}
if (servesSphere("career")) {
  const { registerCareerRoutes } = await import("./modules/career/career.js");
  registerCareerRoutes(app, {
    asyncRoute, contactFavoriteIds, contactForUser, contactOverrides,
    labPdfUploadBody, labPdfUploadRateLimit, pdfUploadFilename, requireAuth,
    requirePrivateSphereOwner, requireSphereReadAccess, uploadedMediaUrlPattern, withMutationLock,
    withSphereOwnerQuery,
  });
}
if (servesSphere("education")) {
  const { registerEducationRoutes } = await import("./modules/education/education.js");
  registerEducationRoutes(app, {
    asyncRoute, courseGroupMoveSchema, courseGroupPatchSchema, detachCourseFromEducationGroup,
    detachEducationItemFromGroup, educationCourseGroupsForUser, educationItemGroupsForUser, educationItemListMoveSchema,
    educationListBelongsToUser, educationListIdSchema, educationListsForUser, formatEventDate,
    mapEducationList, metadataRateLimit, optionalEducationTimeSchema, requireAuth,
    requirePrivateSphereOwner, requireSphereReadAccess, uploadedMediaUrlPattern, withMutationLock,
  });
}
if (servesSphere("wishlist")) {
  const { registerWishlistRoutes } = await import("./modules/wishlist/wishlist.js");
  registerWishlistRoutes(app, {
    asyncRoute, backfillWishPreviews, canViewWish, cleanUser,
    decorateCatalogItems, formatEventDate, getLists, getSharedWishes,
    getVisibleWishGroups, getWishes, listSpaceValues, mapList,
    metadataRateLimit, moodColumns, openRouterCredentialRow, requireAuth,
    resolveCatalogActionItem, resolveOpenRouterApiKey, resolveVkVideoMetadata, runWishGroupTransaction,
    withMutationLock,
  });
}

app.use("/api", (_req, res) => res.status(404).json({ error: "Маршрут API не найден" }));

const redirectLegacyProfile = asyncRoute(async (req, res) => {
  const { rows: [owner] } = await findProfileForAddress(query, req.params.username);
  const address = owner && await profileAddress(query, owner.id);
  return res.set("Cache-Control", "no-store").redirect(301, legacyProfileTarget({
    ...req.params, username: address || req.params.username,
  }, req.originalUrl));
});
for (const prefix of sphereApplication ? [] : ["u", "users"]) {
  app.get(`/${prefix}/:username`, redirectLegacyProfile);
  app.get(`/${prefix}/:username/lists/:listId`, redirectLegacyProfile);
  app.get(`/${prefix}/:username/wishes/:wishId`, redirectLegacyProfile);
}

if (isProduction) {
  const distPath = path.resolve(__dirname, "../dist");
  const entry = sphereApplication ? `${applicationId}.html` : "index.html";
  app.get("/map-frame.html", (_req, res) => res
    .set("Content-Security-Policy", mapFrameContentSecurityPolicy)
    .set("Cache-Control", "no-cache")
    .sendFile(path.join(distPath, "map-frame.html")));
  app.get(/^\/[^/]+\.html$/i, (_req, res) => res.status(404).end());
  if (!sphereApplication) registerAndroidAssetLinks(app, distPath);
  app.use(express.static(distPath, { maxAge: "1y", immutable: true, index: false, redirect: false }));
  app.get("/{*splat}", asyncRoute(async (req, res) => {
    const url = new URL(req.originalUrl, "https://rollapp.invalid");
    const pathname = internalSpherePageUrl(url.pathname, applicationId);
    const profile = !sphereApplication && publicProfileRoute(pathname);
    if (profile && !isReservedProfileUsername(profile.username)) {
      const { rows: [owner] } = await findProfileForAddress(query, profile.username);
      const address = owner && await profileAddress(query, owner.id);
      if (address && address !== profile.username) {
        const target = renamedProfileLocation({ pathname, search: url.search }, profile.username, address);
        return res.set("Cache-Control", "no-store").redirect(302, localizedPageUrl(target));
      }
    }
    const localized = spherePageUrl(req.originalUrl, applicationId);
    if (localized !== req.originalUrl) return res.set("Cache-Control", "no-store").redirect(308, localized);
    return res.sendFile(path.join(distPath, entry), { maxAge: 0 });
  }));
}

app.use((error, req, res, _next) => {
  if (req.path === planningCanvasPath || req.path.startsWith(`${planningCanvasPath}/`)) return planningCanvasError(error, res);
  if (error?.code === "IDENTITY_TEST_NOT_FOUND") return res.status(404).json({ error: error.message });
  if (req.method === "POST" && /^\/api\/profile\/[^/]+\/calendar\/?$/.test(req.path)) {
    if (error?.type === "entity.too.large") return res.status(413).json({ error: "Уменьшите размер QR-кода или число слотов в запросе" });
    if (error?.type === "entity.parse.failed") return res.status(400).json({ error: "Проверьте данные слота" });
  }
  if (req.path === "/api/private-notes" || req.path.startsWith("/api/private-notes/")) {
    res.set("Cache-Control", "private, no-store");
    // Malformed JSON errors may carry the entire raw note in error.body.
    if (error?.type === "entity.too.large") {
      return res.status(413).json({ error: "Текст заметок слишком большой.", code: "DISK_NOTE_TOO_LARGE" });
    }
    if (error?.type === "entity.parse.failed") {
      return res.status(400).json({ error: "Проверьте текст заметок.", code: "DISK_NOTE_VALIDATION" });
    }
    console.error("[disk-notes] Request error", error?.code || error?.name || "unknown");
    return res.status(500).json({ error: "Не удалось открыть или сохранить заметки." });
  }
  console.error(error);
  if (error instanceof z.ZodError) return res.status(400).json({ error: "Проверьте введённые данные" });
  if (error?.type === "entity.too.large") {
    const isPdf = req.originalUrl.startsWith("/api/health/lab-results/uploads")
      || req.originalUrl.startsWith("/api/identity/reports/")
      || req.originalUrl.startsWith("/api/career/performance/import-pdf");
    return res.status(413).json({ error: isPdf ? "PDF должен быть не больше 12 МБ" : "Изображение должно быть не больше 8 МБ" });
  }
  res.status(500).json({ error: "Внутренняя ошибка. Мы уже разбираемся." });
});

const databaseInitialization = await initializeRuntimeDatabase({ environment: process.env, isMemoryDatabase, transaction, migrate: initializeDatabase });
const wishDemandAvailable = !isMemoryDatabase && await transaction(async client => {
  await client.query("SET TRANSACTION READ ONLY");
  return verifyWishDemandSchema(client);
});
planningCanvasAvailable = databaseInitialization !== "verify" || await transaction(async client => {
  await client.query("SET TRANSACTION READ ONLY");
  return verifyPlanningCanvasSchema(client);
});
if (!planningCanvasAvailable) console.warn("Planning canvas sync is unavailable: its additive schema has not been installed.");
diskSyncAvailable = !isMemoryDatabase && getYandexDiskConfig().enabled && await verifyYandexDiskSyncSchema(transaction);
profileMoodAvailable = databaseInitialization !== "verify" || await verifyProfileMoodAvailability(transaction, {
  required: isProduction,
  onMissing: () => console.warn("Profile mood is unavailable: the production journal schema has not been installed."),
});
friendMapAvailable = databaseInitialization !== "verify" || await friendMapSchemaAvailable(transaction, {
  onMissing: () => console.warn("Friend map is unavailable: its additive schema has not been installed."),
});
const runtimeSettings = await query("SELECT value_text FROM application_settings WHERE key=$1", ["telegram_payment_support_url"]);
if (!process.env.TELEGRAM_PAYMENT_SUPPORT_URL && runtimeSettings.rowCount) process.env.TELEGRAM_PAYMENT_SUPPORT_URL = runtimeSettings.rows[0].value_text;
if (databaseInitialization === "verify") console.log("Existing PostgreSQL schema verified without migrations or data cleanup.");

let telegramPoller;
let tonPaymentPoller;
let rewardProofWorker;
let needRewardSettlementWorker;
if (!sphereApplication) {
  await checkRewardProofRuntime();
  if (!isMemoryDatabase) memberAnchor = await startMemberTonAnchor({ pool });
  telegramPoller = startTelegramBotPolling(getTelegramBotRuntimeConfig(), { handleUpdate: handleStarsUpdate });
  tonPaymentPoller = startTonPaymentPolling({ query, transaction });
  rewardProofWorker = startRewardProofWorker({ transaction });
  needRewardSettlementWorker = startNeedRewardSettlementWorker({ query, transaction });
  if (isProduction && diskSyncAvailable) diskSyncWorker = startYandexDiskSync({ query, transaction, track: trackBackgroundTask });
}

const purchasePricePoller = isProduction && !isMemoryDatabase && !splitPlatform && servesSphere("wishlist") ? startPurchasePriceChecks({
  query, transaction, onError: () => console.warn("[purchase-prices] Scheduled check failed"),
}) : null;

previewSubscriptionWorker?.start();
const server = app.listen(port, "0.0.0.0", () => {
  console.log(`Rollapp ${applicationId} listening on ${port}`);
});

async function shutdown() {
  memberAnchor.stop?.();
  telegramPoller?.stop();
  tonPaymentPoller?.stop();
  rewardProofWorker?.stop();
  needRewardSettlementWorker?.stop();
  diskSyncWorker?.stop();
  const previewSubscriptionCheck = previewSubscriptionWorker?.stop();
  const purchasePriceCheck = purchasePricePoller?.stop();
  server.close(async () => {
    if (backgroundTasks.size || purchasePriceCheck || previewSubscriptionCheck) {
      await Promise.race([
        Promise.allSettled([...backgroundTasks, purchasePriceCheck, previewSubscriptionCheck]),
        new Promise((resolve) => setTimeout(resolve, 20_000)),
      ]);
    }
    await pool.end();
    await vehicleCatalog.close();
    process.exit(0);
  });
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
