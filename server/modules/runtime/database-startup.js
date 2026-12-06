import { verifyWishDemandSchema } from "../wishlist/wish-demand-schema.js";
import { verifyMarketplaceSettlementSchema } from "../checkout/marketplace-settlements-schema.js";
import { getYandexDiskConfig } from "./yandex-disk.js";
import { isReservedProfileUsername } from "../profile/profile-paths.js";
import { verifyAccountBackupSchema } from "../../account-backup.js";
import { profileDiskEnabled } from "../profile/yandex-disk-profile.js";
import { verifyNoteGroupsSql } from "../planning/note-groups.js";
import { verifyPlanningEventSharingSchema } from "../planning/planning-attendees.js";
import { verifyNotificationSchema } from "../notifications/notification-schema.js";
import { previewSubscriptionNotificationsEnabled } from "../notifications/preview-notifications-config.js";
import { verifyProfilePublicationsSchema } from "../profile/profile-publications.js";
import { verifyGiftCardSchema } from "../loyalty/gift-cards-schema.js";

// Development reconnects to an existing production database. A reconnect must
// never run the normal schema/data migration and reservation cleanup routine.
export async function initializeRuntimeDatabase({ environment = process.env, isMemoryDatabase, transaction, migrate }) {
  const mode = environment.ROLLAPP_DATABASE_INITIALIZATION || "migrate";
  if (!["migrate", "verify"].includes(mode)) throw new Error("ROLLAPP_DATABASE_INITIALIZATION должен быть migrate или verify.");
  const notificationToken = environment.ROLLAPP_EVE_NOTIFICATION_TOKEN;
  if (notificationToken && (mode !== "verify" || notificationToken.length < 32)) {
    throw new Error("Оповещения eve требуют режим базы verify и токен длиной не менее 32 символов.");
  }
  if (profileDiskEnabled(environment) && mode !== "verify") throw new Error("Профиль на Яндекс Диске требует режим базы verify.");
  if (environment.ROLLAPP_ANDROID_AUTH_ENABLED === "true" && mode !== "verify") {
    throw new Error("Вход Rollapp для Android требует режим базы verify.");
  }
  const nativeDeviceAuthEnabled = environment.ROLLAPP_NATIVE_DEVICE_AUTH_ENABLED === "true";
  if (nativeDeviceAuthEnabled && mode !== "verify") {
    throw new Error("Подключение iPhone требует режим базы verify.");
  }
  if (environment.ROLLAPP_MARKETPLACE_SETTLEMENTS_ENABLED === "true" && mode !== "verify") {
    throw new Error("Защищённые покупки требуют режим базы verify.");
  }
  if (mode === "migrate") { await migrate(); return mode; }
  if (isMemoryDatabase) throw new Error("Проверка существующей базы требует настроенный production PostgreSQL. Демо-база отключена.");
  await transaction(async client => {
    await client.query("SET TRANSACTION READ ONLY");
    const users = await client.query("SELECT username FROM users");
    const reserved = users.rows.map(row => row.username).filter(isReservedProfileUsername);
    if (reserved.length) throw new Error(`Reserved profile usernames already exist: ${reserved.join(", ")}`);
    // Check the columns required by authentication and the edited documents.
    // LIMIT 0 validates the real schema without reading profile/document data.
    await client.query("SELECT account_type,business_category,seller_space FROM users LIMIT 0");
    await client.query("SELECT username,user_id FROM profile_username_aliases LIMIT 0");
    await verifyProfilePublicationsSchema(client);
    await client.query("SELECT user_id,contact_ids,description,expected_result,actual_result,due_on,start_time,location FROM planning_tasks LIMIT 0");
    await verifyPlanningEventSharingSchema(client);
    await client.query("SELECT token_hash,user_id,expires_at FROM sessions LIMIT 0");
    await client.query("SELECT member_number,can_invite FROM users LIMIT 0");
    await client.query("SELECT token_hash,recipient_email,expires_at,delivery_status,consumed_by FROM account_invites LIMIT 0");
    await client.query("SELECT invite_token_hash FROM yandex_oauth_attempts LIMIT 0");
    if (environment.ROLLAPP_ANDROID_AUTH_ENABLED === "true") {
      await client.query("SELECT state_hash,code_verifier,next_path,purpose,user_id,expires_at FROM yandex_oauth_attempts LIMIT 0");
    }
    if (nativeDeviceAuthEnabled) {
      await client.query("SELECT state_hash,code_verifier,next_path,purpose,user_id,expires_at,created_at FROM yandex_oauth_attempts LIMIT 0");
    }
    await client.query("SELECT receipt_hash,chain_status,chain_boc,chain_seqno,chain_valid_until FROM membership_receipts LIMIT 0");
    await client.query("SELECT user_id,section,content_json,updated_at FROM identity_content LIMIT 0");
    await client.query("SELECT user_id,section,content_json,updated_at FROM career_content LIMIT 0");
    await client.query("SELECT wishlist_links FROM users LIMIT 0");
    await client.query("SELECT enabled_spheres FROM users LIMIT 0");
    await client.query("SELECT enabled_planning_sections FROM users LIMIT 0");
    await client.query("SELECT id,user_id,image_url FROM health_medications LIMIT 0");
    if (notificationToken || previewSubscriptionNotificationsEnabled(environment)) await verifyNotificationSchema(client);
    await client.query("SELECT id,user_id,title,content,created_at,updated_at FROM planning_notes LIMIT 0");
    await client.query(verifyNoteGroupsSql);
    await client.query("SELECT id,user_id,tracker,entry_on,data_json,created_at,updated_at FROM health_tracker_entries LIMIT 0");
    await client.query("SELECT user_id,contact_id,source_order FROM contact_overrides LIMIT 0");
    await client.query("SELECT user_id,content_json FROM health_lab_content LIMIT 0");
    await client.query("SELECT id,user_id,source_path,file_sha256,size_bytes FROM private_files LIMIT 0");
    await client.query("SELECT wish_id,user_id,created_at FROM wish_participants LIMIT 0");
    await client.query("SELECT key,value_text FROM application_settings LIMIT 0");
    await client.query("SELECT business_user_id,space,title,description,published FROM wishlist_business_pages LIMIT 0");
    await client.query("SELECT id,business_user_id,space,title,description,brand,image_url,action_url,price,active,updated_at FROM wishlist_business_items LIMIT 0");
    await client.query("SELECT id,item_id,buyer_user_id,dismissed FROM wishlist_business_offers LIMIT 0");
    await client.query("SELECT id,business_user_id,recipient_id,item_id,wishlist_item_id,item_title,price_rolls,fulfillment_terms,expires_at,created_at,idempotency_key,purchase_id FROM business_personal_offers LIMIT 0");
    await verifyWishDemandSchema(client);
    await client.query("SELECT follower_id,following_id FROM follows LIMIT 0");
    await client.query("SELECT id,business_user_id,sphere FROM business_marketplace_items LIMIT 0");
    await verifyGiftCardSchema(client);

    await client.query("SELECT id,group_id,owner_id,title,target,accepting,created_at FROM wish_group_fundraisers LIMIT 0");
    await client.query("SELECT transaction_id,fundraiser_id,sender_id,idempotency_key FROM wish_group_contributions LIMIT 0");
    await client.query("SELECT id,user_id,video_data,size_bytes,duration_seconds,created_at,expires_at FROM stories LIMIT 0");
    await verifyMarketplaceSettlementSchema(client, {
      required: environment.ROLLAPP_MARKETPLACE_SETTLEMENTS_ENABLED === "true",
    });
    if (environment.ROLLAPP_NEED_REWARDS_ENABLED === "true") {
      await client.query("SELECT id,user_id,title,description,category,status,idempotency_key,created_at FROM reward_needs LIMIT 0");
      await client.query("SELECT id,need_id,business_id,description,reward,status,idempotency_key,expires_at,claim_at,settled_at,dispute_reason,created_at FROM reward_need_offers LIMIT 0");
      await client.query("SELECT id,offer_id,user_id,kind,amount,created_at FROM reward_need_entries LIMIT 0");
      await client.query("SELECT id,offer_id,actor_id,action,note,created_at FROM reward_need_events LIMIT 0");
      await client.query("SELECT offer_id,content,digest,status,proof,bitcoin_height,bitcoin_hash,verified_at,attempts,next_attempt_at,lease_token,last_error,created_at FROM reward_blockchain_receipts LIMIT 0");
    }
    if (environment.YANDEX_DISK_BACKUP_ENABLED === "true") await verifyAccountBackupSchema(client);
    if (profileDiskEnabled(environment)) {
      if (!getYandexDiskConfig(environment).enabled) throw new Error("Хранилище профиля требует настроенное подключение к Яндекс Диску.");
      await client.query("SELECT disk_profile_head FROM users LIMIT 0");
    }
    if (getYandexDiskConfig(environment).enabled) {
      await client.query("SELECT user_id,oauth_client_id,folder_id,encrypted_tokens,revision FROM yandex_disk_notes LIMIT 0");
    }
  });
  return mode;
}
