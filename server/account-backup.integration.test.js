import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Writable } from "node:stream";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import { verifyAccountBackupSchema, writeAccountBackup } from "./account-backup.js";
import { readPlanningCanvas, savePlanningCanvas, verifyPlanningCanvasSchema } from "./modules/planning/planning-canvas.js";
import { readCommercePreferences, saveCommercePreferences } from "./modules/profile/profile-commerce.js";
import { SUBSCRIPTION_REMINDER_KIND } from "../shared/modules/calendar/subscription-calendar.js";

test("Yandex Disk snapshots scope wishes, appointments, announcements, invites and reminders by account", {
  skip: process.env.ROLLAPP_TEST_ACCOUNT_BACKUP !== "1",
}, async () => {
  const { productionRollsDatabase } = await import("../scripts/rolls-database.mjs");
  const db = await productionRollsDatabase();
  try {
    await db.transaction(async (client) => {
      await client.query("SET TRANSACTION READ ONLY");
      await verifyAccountBackupSchema(client);
    });

    const client = await db.pool.connect();
    const [owner, participant, otherParticipant, outsider] = Array.from({ length: 4 }, () => randomUUID());
    const accounts = [owner, participant, otherParticipant, outsider];
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
      await client.query("SET LOCAL lock_timeout='3s'");
      await client.query("SET LOCAL statement_timeout='20s'");
      await client.query("SET LOCAL idle_in_transaction_session_timeout='60s'");
      for (const id of accounts) {
        await client.query(
          "INSERT INTO users (id,email,username,name,password_hash) VALUES ($1,$2,$3,'Account backup test','unusable')",
          [id, `${id}@backup-test.invalid`, `backup-${id.slice(0, 18)}`],
        );
      }
      const ownerSettings = await saveCommercePreferences((write) => write(client), owner, { finance: true, marketplace: true });
      assert.equal(readCommercePreferences(ownerSettings.enabled_spheres).finance, true);
      const canvasSchemaPresent = await verifyPlanningCanvasSchema(client);
      const canvasDocument = { version: 1, nodes: [{ id: "root", kind: "idea", x: 10.5, y: -20, text: "Личная мысль ✨", color: "violet" }], edges: [] };
      if (canvasSchemaPresent) {
        const query = client.query.bind(client);
        const first = await savePlanningCanvas(query, owner, { revision: 0, document: canvasDocument });
        assert.equal(first.revision, 1);
        assert.equal(await savePlanningCanvas(query, owner, { revision: 0, document: canvasDocument }), undefined);
        const edits = await Promise.all([canvasDocument, canvasDocument].map(document => savePlanningCanvas(query, owner, { revision: 1, document })));
        assert.equal(edits.filter(Boolean).length, 1);
        assert.equal((await readPlanningCanvas(query, owner)).revision, 2);
        assert.deepEqual((await readPlanningCanvas(query, participant)).document.nodes, []);
        assert.equal(await savePlanningCanvas(query, participant, { revision: 2, document: canvasDocument }), undefined);
        const empty = { version: 1, nodes: [], edges: [] };
        assert.equal((await savePlanningCanvas(query, otherParticipant, { revision: 0, document: empty })).revision, 1);
        assert.deepEqual((await readPlanningCanvas(query, otherParticipant)).document, empty);
      }
      const wishId = randomUUID();
      await client.query("INSERT INTO wishes (id,user_id,title,privacy) VALUES ($1,$2,'Private shared wish','private')", [wishId, owner]);
      await client.query("INSERT INTO wish_participants (wish_id,user_id) VALUES ($1,$2),($1,$3)", [wishId, participant, otherParticipant]);
      const meetingId = randomUUID();
      await client.query(`INSERT INTO planning_tasks (id,user_id,title,description,status,due_on,start_time,location)
        VALUES ($1,$2,'Shared meeting','Agenda','todo','2030-01-02','10:00','Meeting room')`, [meetingId, owner]);
      await client.query("INSERT INTO planning_task_attendees (task_id,user_id) VALUES ($1,$2)", [meetingId, participant]);
      const subscriptionId = randomUUID();
      const subscriptionItems = [
        { kind: "calendar-subscription-price", price: { amountMinor: 49950, currency: "RUB" } },
        { kind: SUBSCRIPTION_REMINDER_KIND, reminder: { daysBefore: 3, timeZone: "Europe/Moscow" } },
      ];
      await client.query(`INSERT INTO planning_tasks (id,user_id,title,due_on,space_id,related_items)
        VALUES ($1,$2,'Music subscription','2030-01-03','subscriptions',$3)`, [subscriptionId, owner, JSON.stringify(subscriptionItems)]);
      const inviteId = randomUUID();
      await client.query(`INSERT INTO account_invites (id,token_hash,recipient_email,created_by,expires_at)
        VALUES ($1,$1,'invite@backup-test.invalid',$2,CURRENT_TIMESTAMP+INTERVAL '1 day')`, [inviteId, owner]);
      const { rows: [{ publications, payments }] } = await client.query(`SELECT
        to_regclass('profile_session_slots') IS NOT NULL AS publications,
        EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('profile_session_slots')
          AND attname='price_rub' AND NOT attisdropped) AS payments`);
      const slot = randomUUID();
      const unbooked = randomUUID();
      const booking = randomUUID();
      const announcement = randomUUID();
      const paymentUrl = "https://qr.nspk.ru/TESTBOOKING";
      const paymentQr = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/is8AAAAASUVORK5CYII=";
      if (publications) {
        await client.query(`INSERT INTO profile_session_slots (id,owner_id,starts_at,ends_at,title)
          VALUES ($1,$3,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP+INTERVAL '1 hour','Booked'),
                 ($2,$3,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP+INTERVAL '1 hour','Unbooked')`, [slot, unbooked, owner]);
        if (payments) {
          await client.query("UPDATE profile_session_slots SET price_rub=2500,payment_url=$2,payment_qr=$3 WHERE id=$1",
            [slot, paymentUrl, paymentQr]);
        }
        await client.query("INSERT INTO profile_session_bookings (id,slot_id,guest_id) VALUES ($1,$2,$3)", [booking, slot, participant]);
        await client.query("INSERT INTO profile_announcements (id,owner_id,title,body) VALUES ($1,$2,'Title','Body')", [announcement, owner]);
      }
      const { rows: [{ notifications }] } = await client.query("SELECT to_regclass('notification_reminders') IS NOT NULL AS notifications");
      const reminder = randomUUID();
      if (notifications) {
        await client.query(`INSERT INTO notification_preferences (user_id,time_zone,medication_reminders,daily_overview)
          VALUES ($1,'Europe/Moscow',false,true),($2,'UTC',false,false)`, [owner, participant]);
        await client.query(`INSERT INTO notification_reminders (id,user_id,title,start_on,remind_at,repeats_daily)
          VALUES ($1,$2,'Owner reminder','2030-01-01','08:45',true),($1,$3,'Other reminder','2030-01-01','08:45',false)`, [reminder, owner, participant]);
        await client.query(`INSERT INTO user_notifications (id,user_id,kind,source_id,title,scheduled_at,local_day,local_time)
          OVERRIDING SYSTEM VALUE VALUES (-1,$1,'custom',$3,'Owner notice','2030-01-01T05:45:00Z','2030-01-01','08:45'),
                                         (-2,$2,'custom',$3,'Other notice','2030-01-01T08:45:00Z','2030-01-01','08:45')`, [owner, participant, reminder]);
      }
      const { rows: [{ friendMap }] } = await client.query(
        "SELECT to_regclass('friend_map_preferences') IS NOT NULL AS \"friendMap\"",
      );
      if (friendMap) {
        await client.query(`INSERT INTO friend_map_preferences (user_id,share_location,nearby_notifications)
          VALUES ($1,true,true),($2,true,false)`, [owner, participant]);
        await client.query(`INSERT INTO friend_map_locations
          (user_id,longitude,latitude,accuracy_meters,observed_at,expires_at)
          VALUES ($1,30.3,59.9,10,statement_timestamp(),statement_timestamp()+interval '10 minutes'),
                 ($2,30.31,59.91,20,statement_timestamp(),statement_timestamp()+interval '10 minutes')`, [owner, participant]);
        await client.query(`INSERT INTO friend_map_proximity
          (user_id,friend_id,nearby,last_distance_meters,last_entered_at)
          VALUES ($1,$2,true,900,statement_timestamp())`, [owner, participant]);
      }

      const { rows: [{ fundraiserAccounts }] } = await client.query(
        `SELECT to_regclass('wish_group_fundraiser_reserves') IS NOT NULL AS "fundraiserAccounts"`,
      );
      const fundraiserId = randomUUID();
      const reserveId = randomUUID();
      if (fundraiserAccounts) {
        await client.query("INSERT INTO wish_group_fundraisers (id,owner_id,title,target,accepting) VALUES ($1,$2,'Archived',250,false)", [fundraiserId, owner]);
        await client.query("INSERT INTO wish_group_fundraiser_reserves (id,fundraiser_id,amount) VALUES ($1,$2,100)", [reserveId, fundraiserId]);
      }

      const snapshot = async (userId) => {
        const chunks = [];
        // The fixture rows and the exporter share the outer rollback-only
        // transaction. Production still sets its own READ ONLY transaction.
        await writeAccountBackup({
          transaction: (exportSnapshot) => exportSnapshot({
            query: (sql, params) => sql === "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY"
              ? Promise.resolve()
              : client.query(sql, params),
          }),
          userId,
          createdAt: new Date().toISOString(),
          output: new Writable({ write(chunk, _encoding, done) { chunks.push(chunk); done(); } }),
          signal: AbortSignal.timeout(30_000),
        });
        return JSON.parse(gunzipSync(Buffer.concat(chunks))).tables;
      };

      const ownerSnapshot = await snapshot(owner);
      const memberSnapshot = await snapshot(participant);
      const outsiderSnapshot = await snapshot(outsider);
      assert.deepEqual(ownerSnapshot.users.map(({ id }) => id), [owner]);
      assert.equal(readCommercePreferences(ownerSnapshot.users[0].enabled_spheres).marketplace, true);
      assert.deepEqual(memberSnapshot.users.map(({ id }) => id), [participant]);
      assert.equal(readCommercePreferences(memberSnapshot.users[0].enabled_spheres).marketplace, false);
      if (fundraiserAccounts) {
        const [reserve] = ownerSnapshot.wish_group_fundraiser_reserves;
        assert.deepEqual(Object.keys(reserve).sort(), ["amount", "created_at", "fundraiser_id", "id", "kind"]);
        assert.equal(reserve.id, reserveId);
        assert.equal(reserve.fundraiser_id, fundraiserId);
        assert.equal(reserve.kind, "reserve");
        assert.equal(reserve.amount, 100);
        assert.deepEqual(memberSnapshot.wish_group_fundraiser_reserves, []);
        assert.deepEqual(outsiderSnapshot.wish_group_fundraiser_reserves, []);
      } else {
        assert(!Object.hasOwn(ownerSnapshot, "wish_group_fundraiser_reserves"));
      }
      if (canvasSchemaPresent) {
        const [canvas] = ownerSnapshot.planning_canvas_documents;
        assert.deepEqual(Object.keys(canvas).sort(), ["created_at", "document", "id", "title", "updated_at", "user_id"]);
        assert.deepEqual(canvas.document, canvasDocument);
        assert.equal(canvas.user_id, owner);
        assert.deepEqual(memberSnapshot.planning_canvas_documents, []);
        assert.deepEqual(outsiderSnapshot.planning_canvas_documents, []);
      }
      assert.deepEqual(ownerSnapshot.wish_participants.map(({ user_id }) => user_id).sort(), [participant, otherParticipant].sort());
      for (const row of ownerSnapshot.wish_participants) {
        assert.deepEqual(Object.keys(row).sort(), ["created_at", "user_id", "wish_id"]);
        assert.equal(row.wish_id, wishId);
        assert(Number.isFinite(Date.parse(row.created_at)));
      }
      assert.deepEqual(memberSnapshot.wish_participants, ownerSnapshot.wish_participants.filter(({ user_id }) => user_id === participant));
      assert.equal(ownerSnapshot.wishes[0].id, wishId);
      assert.deepEqual(memberSnapshot.wishes, []);
      assert.deepEqual(outsiderSnapshot.wish_participants, []);
      assert.deepEqual(outsiderSnapshot.wishes, []);
      assert.equal(ownerSnapshot.planning_tasks.find(({ id }) => id === meetingId).location, "Meeting room");
      assert.deepEqual(ownerSnapshot.planning_tasks.find(({ id }) => id === subscriptionId).related_items, subscriptionItems);
      assert.deepEqual(memberSnapshot.planning_tasks, []);
      assert.equal(ownerSnapshot.planning_task_attendees.length, 1);
      assert.deepEqual(Object.keys(ownerSnapshot.planning_task_attendees[0]).sort(), ["created_at", "task_id", "user_id"]);
      assert.equal(ownerSnapshot.planning_task_attendees[0].task_id, meetingId);
      assert.equal(ownerSnapshot.planning_task_attendees[0].user_id, participant);
      assert(Number.isFinite(Date.parse(ownerSnapshot.planning_task_attendees[0].created_at)));
      assert.deepEqual(memberSnapshot.planning_task_attendees, ownerSnapshot.planning_task_attendees);
      assert.deepEqual(outsiderSnapshot.planning_task_attendees, []);
      assert.equal(ownerSnapshot.account_invites[0].id, inviteId);
      assert.equal("token_hash" in ownerSnapshot.account_invites[0], false);
      assert.deepEqual(outsiderSnapshot.account_invites, []);
      if (publications) {
        assert.deepEqual(ownerSnapshot.profile_session_slots.map(({ id }) => id).sort(), [slot, unbooked].sort());
        assert.deepEqual(memberSnapshot.profile_session_slots.map(({ id }) => id), [slot]);
        if (payments) {
          const ownerSlot = ownerSnapshot.profile_session_slots.find(row => row.id === slot);
          assert.equal(ownerSlot.price_rub, 2500);
          assert.equal(ownerSlot.payment_url, paymentUrl);
          assert.equal(ownerSlot.payment_qr, paymentQr);
          assert.equal(ownerSnapshot.profile_session_slots.find(row => row.id === unbooked).price_rub, null);
          const [guestSlot] = memberSnapshot.profile_session_slots;
          assert.equal(guestSlot.price_rub, 2500);
          assert(!Object.hasOwn(guestSlot, "payment_url"));
          assert(!Object.hasOwn(guestSlot, "payment_qr"));
        }
        assert.equal(memberSnapshot.profile_session_bookings.length, 1);
        assert.deepEqual({
          id: memberSnapshot.profile_session_bookings[0].id,
          slot_id: memberSnapshot.profile_session_bookings[0].slot_id,
          guest_id: memberSnapshot.profile_session_bookings[0].guest_id,
          status: memberSnapshot.profile_session_bookings[0].status,
          responded_at: memberSnapshot.profile_session_bookings[0].responded_at,
        }, { id: booking, slot_id: slot, guest_id: participant, status: "confirmed", responded_at: null });
        assert(Number.isFinite(Date.parse(memberSnapshot.profile_session_bookings[0].created_at)));
        assert.deepEqual(ownerSnapshot.profile_session_bookings, memberSnapshot.profile_session_bookings);
        assert.deepEqual(outsiderSnapshot.profile_session_slots, []);
        assert.deepEqual(outsiderSnapshot.profile_session_bookings, []);
        assert.equal(ownerSnapshot.profile_announcements[0].id, announcement);
        assert.deepEqual(memberSnapshot.profile_announcements, []);
      }
      if (notifications) {
        assert.deepEqual(ownerSnapshot.notification_preferences.map(row => row.user_id), [owner]);
        assert.deepEqual(memberSnapshot.notification_preferences.map(row => row.user_id), [participant]);
        assert.deepEqual(ownerSnapshot.notification_reminders.map(row => row.title), ["Owner reminder"]);
        assert.deepEqual(memberSnapshot.notification_reminders.map(row => row.title), ["Other reminder"]);
        assert.deepEqual(ownerSnapshot.user_notifications.map(row => row.title), ["Owner notice"]);
        assert.deepEqual(memberSnapshot.user_notifications.map(row => row.title), ["Other notice"]);
        assert(!Object.hasOwn(ownerSnapshot.user_notifications[0], "source_id"));
        assert(!Object.hasOwn(ownerSnapshot.notification_preferences[0], "updated_at"));
        assert(!Object.hasOwn(ownerSnapshot.notification_reminders[0], "updated_at"));
        for (const table of ["notification_preferences", "notification_reminders", "user_notifications"]) {
          assert.deepEqual(outsiderSnapshot[table], []);
        }
      }
      if (friendMap) {
        assert.deepEqual(ownerSnapshot.friend_map_preferences, [{
          user_id: owner, share_location: true, nearby_notifications: true,
        }]);
        assert.deepEqual(memberSnapshot.friend_map_preferences, [{
          user_id: participant, share_location: true, nearby_notifications: false,
        }]);
        assert.deepEqual(outsiderSnapshot.friend_map_preferences, []);
        for (const snapshotTables of [ownerSnapshot, memberSnapshot, outsiderSnapshot]) {
          assert.equal(Object.hasOwn(snapshotTables, "friend_map_locations"), false);
          assert.equal(Object.hasOwn(snapshotTables, "friend_map_proximity"), false);
        }
      }
    } finally {
      try { await client.query("ROLLBACK"); } finally { client.release(); }
    }
    const persisted = await db.query("SELECT count(*)::int AS count FROM users WHERE id=ANY($1::text[])", [accounts]);
    assert.equal(persisted.rows[0].count, 0);
  } finally {
    await db.pool.end();
  }
});
