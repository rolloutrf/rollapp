import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import express from "express";
import { ZodError } from "zod";
import { registerProfilePublicationRoutes } from "./modules/profile/profile-publications.js";

test("profile publications and booking ownership on production PostgreSQL", {
  skip: process.env.ROLLAPP_TEST_PROFILE_PUBLICATIONS !== "1",
}, async () => {
  const { productionRollsDatabase } = await import("../scripts/rolls-database.mjs");
  const db = await productionRollsDatabase();
  const client = await db.pool.connect();
  const query = client.query.bind(client);
  let server;
  try {
    await query("BEGIN");
    await query("SET LOCAL lock_timeout='5s'");
    await query("SET LOCAL statement_timeout='10s'");
    await query("SET LOCAL idle_in_transaction_session_timeout='60s'");
    // Fail before creating any fixtures when the separately authorized schema is absent.
    await query("SELECT id,price_rub,payment_url,payment_qr FROM profile_session_slots LIMIT 0");
    await query("SELECT id FROM profile_session_bookings LIMIT 0");
    await query("SELECT id FROM profile_announcements LIMIT 0");

    const viewers = new Map();
    const profiles = [];
    for (const name of ["Host", "Guest", "Other"]) {
      const id = randomUUID();
      const username = `publication-${id.slice(0, 20)}`;
      const token = randomUUID();
      await query(
        "INSERT INTO users (id,email,username,name,password_hash) VALUES ($1,$2,$3,$4,$5)",
        [id, `${id}@profile-publications-test.invalid`, username, name, "unusable"],
      );
      viewers.set(token, { id });
      profiles.push({ id, username, token });
    }
    const [host, guest, other] = profiles;
    const app = express();
    const requireAuth = (req, res, next) => req.user ? next() : res.sendStatus(401);
    app.use(express.json(), (req, _res, next) => {
      req.user = viewers.get(req.get("X-Publication-Test-Token"));
      next();
    });
    const asyncRoute = handler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
    const notifications = [];
    registerProfilePublicationRoutes(app, {
      requireAuth, query, transaction: callback => callback(client), asyncRoute,
      notifyBooking: async (_client, event) => { notifications.push(event); },
    });
    app.use((error, _req, res, _next) => res.status(error instanceof ZodError ? 400 : 500).json({ error: error.code ?? error.message }));
    server = await new Promise(resolve => { const instance = app.listen(0, "127.0.0.1", () => resolve(instance)); });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const base = `${origin}/api/profile`;
    const request = async (method, path, viewer, body, owner = host) => {
      const response = await fetch(`${base}/${owner.username}${path}`, {
        method,
        headers: { "Content-Type": "application/json", ...(viewer && { "X-Publication-Test-Token": viewer.token }) },
        ...(body && { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(15_000),
      });
      return {
        status: response.status,
        cache: response.headers.get("cache-control"),
        data: await response.json().catch(() => null),
      };
    };
    const respond = async (bookingId, viewer, decision, paymentReceived) => {
      const response = await fetch(`${origin}/api/profile-bookings/${bookingId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...(viewer && { "X-Publication-Test-Token": viewer.token }) },
        body: JSON.stringify({ decision, paymentReceived }),
        signal: AbortSignal.timeout(15_000),
      });
      return { status: response.status, data: await response.json().catch(() => null) };
    };
    const calendar = "/calendar";
    const board = "/announcements";
    const { rows: [{ starts_at }] } = await query("SELECT clock_timestamp() + interval '1 day' AS starts_at");
    const slot = { id: randomUUID(), startsAt: starts_at.toISOString(), title: "Review session", duration: 60 };
    const slotPath = `${calendar}/${slot.id}`;
    assert.equal((await request("POST", calendar, null, slot)).status, 401);
    assert.equal((await request("POST", calendar, other, slot)).status, 403);
    assert.equal((await request("POST", calendar, host, slot)).status, 201);
    assert.equal((await request("POST", calendar, host, slot)).status, 201);
    assert.equal((await request("POST", calendar, host, { ...slot, id: randomUUID() })).status, 409);
    assert.equal((await request("POST", `${slotPath}/book`, host)).status, 403);
    const open = await request("GET", calendar);
    assert.equal(open.status, 200);
    assert.equal(open.cache, "private, no-store");
    assert.deepEqual(open.data.slots, [{
      id: slot.id,
      title: slot.title,
      priceRub: null,
      startsAt: slot.startsAt,
      endsAt: new Date(starts_at.getTime() + 60 * 60_000).toISOString(),
      bookingId: null,
      bookingStatus: null,
      requestedAt: null,
      bookedByMe: false,
    }]);
    assert.deepEqual((await request("GET", calendar, null, undefined, guest)).data.slots, []);

    assert.equal((await request("POST", `${slotPath}/book`, guest, { acceptedPriceRub: 2500 })).status, 409);
    const booking = await request("POST", `${slotPath}/book`, guest);
    assert.equal(booking.status, 200, JSON.stringify(booking.data));
    const bookingId = booking.data.bookingId;
    assert.ok(bookingId);
    assert.equal(booking.data.bookingStatus, "pending");
    assert.equal((await request("POST", `${slotPath}/book`, guest)).data.bookingId, bookingId);
    assert.equal((await request("POST", `${slotPath}/book`, other)).status, 409);
    assert.equal((await request("DELETE", slotPath, host)).status, 409);
    assert.deepEqual((await request("GET", calendar)).data.slots, []);
    assert.deepEqual((await request("GET", calendar, other)).data.slots, []);
    const mySlot = (await request("GET", calendar, guest)).data.slots[0];
    assert.equal(mySlot.bookedByMe, true);
    assert.equal(mySlot.bookingStatus, "pending");
    assert.equal(mySlot.guestName, undefined);
    assert.equal((await request("GET", calendar, host)).data.slots[0].guestName, "Guest");
    assert.equal((await respond(bookingId, other, "confirm")).status, 403);
    assert.deepEqual((await respond(bookingId, host, "confirm")).data, { bookingId, bookingStatus: "confirmed" });
    assert.equal((await respond(bookingId, host, "confirm")).data.bookingStatus, "confirmed");
    assert.equal((await request("GET", calendar, guest)).data.slots[0].bookingStatus, "confirmed");

    const bookingPath = `${slotPath}/bookings/${bookingId}`;
    await request("DELETE", bookingPath, other);
    assert.equal((await request("GET", calendar, guest)).data.slots[0].bookingId, bookingId);
    assert.equal((await request("DELETE", bookingPath, guest)).status, 200);
    const bookedAgain = (await request("POST", `${slotPath}/book`, other)).data.bookingId;
    assert.ok(bookedAgain && bookedAgain !== bookingId);
    await request("DELETE", bookingPath, host);
    assert.equal((await request("GET", calendar, other)).data.slots[0].bookingId, bookedAgain);
    assert.equal((await respond(bookedAgain, host, "decline")).data.bookingStatus, "declined");
    assert.equal((await request("GET", calendar)).data.slots[0].bookingId, null);
    assert.equal((await request("DELETE", slotPath, host)).status, 200);
    assert.deepEqual((await request("GET", calendar)).data.slots, []);

    const nextDay = hours => ({
      ...slot, id: randomUUID(),
      startsAt: new Date(+starts_at + hours * 3_600_000).toISOString(),
    });
    const pair = [nextDay(24), nextDay(25)];
    const batch = { slots: pair };
    const ids = pair.map(item => item.id);
    assert.equal((await request("POST", calendar, other, batch)).status, 403);
    const overlapping = { ...pair[0], id: randomUUID(), startsAt: new Date(Date.parse(pair[0].startsAt) + 30 * 60_000).toISOString() };
    assert.equal((await request("POST", calendar, host, { slots: [...pair, overlapping] })).status, 409);
    assert.deepEqual((await request("GET", calendar)).data.slots, []);
    assert.deepEqual((await request("POST", calendar, host, batch)).data, { ids });
    assert.deepEqual((await request("POST", calendar, host, batch)).data, { ids });
    assert.equal((await request("POST", calendar, host, { slots: [overlapping, nextDay(26)] })).status, 409);
    assert.deepEqual((await request("GET", calendar)).data.slots.map(item => item.id), ids);
    assert.equal((await request("POST", calendar, host, { slots: [pair[0], pair[0]] })).status, 400);

    const paid = nextDay(27);
    const paidSlots = [paid, nextDay(28)];
    const transfer = {
      priceRub: 2500,
      paymentUrl: "https://qr.nspk.ru/test-consultation",
      paymentQr: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO9f1S8AAAAASUVORK5CYII=",
    };
    assert.equal((await request("POST", calendar, host, { ...paid, priceRub: 2500 })).status, 400);
    assert.equal((await request("POST", calendar, host, { ...paid, ...transfer, paymentUrl: "http://qr.nspk.ru/test" })).status, 400);
    assert.equal((await request("POST", calendar, host, { slots: [{ ...paid, ...transfer }], payment: transfer })).status, 400);
    assert.equal((await request("POST", calendar, host, { slots: paidSlots, payment: transfer })).status, 201);
    assert.equal((await request("POST", calendar, host, { ...paid, ...transfer })).status, 201);
    assert.equal((await request("POST", calendar, host, { ...paid, ...transfer, priceRub: 2600 })).status, 409);
    assert.equal((await request("POST", calendar, host, { ...paid, ...transfer, paymentQr: null })).status, 409);
    const readPaid = async viewer => (await request("GET", calendar, viewer)).data.slots.find(item => item.id === paid.id);
    for (const visitor of [null, other]) {
      const listed = await readPaid(visitor);
      assert.equal(listed.priceRub, 2500);
      assert.equal(Object.hasOwn(listed, "paymentUrl"), false);
      assert.equal(Object.hasOwn(listed, "paymentQr"), false);
    }
    assert.equal((await readPaid(host)).paymentQr, transfer.paymentQr);
    const planner = (await request("GET", `${calendar}?summary=1`, host)).data;
    assert.equal(planner.isOwner, true);
    assert.equal(planner.slots.find(item => item.id === paid.id).priceRub, 2500);
    assert.ok(planner.slots.every(item => !Object.hasOwn(item, "paymentUrl") && !Object.hasOwn(item, "paymentQr")));
    const paidPath = `${calendar}/${paid.id}/book`;
    const consent = { acceptedPriceRub: 2500 };
    assert.equal((await request("POST", paidPath, null, consent)).status, 401);
    assert.equal((await request("POST", paidPath, guest)).status, 409);
    assert.equal((await request("POST", paidPath, guest, { acceptedPriceRub: 2400 })).status, 409);
    assert.equal((await readPaid()).bookingId, null);
    const reserved = await request("POST", paidPath, guest, consent);
    assert.equal(reserved.status, 200);
    const paidBooking = reserved.data.bookingId;
    assert.deepEqual(reserved.data, { bookingId: paidBooking, bookingStatus: "pending", ...transfer });
    assert.deepEqual((await request("POST", paidPath, guest, consent)).data, reserved.data);
    assert.equal((await request("POST", paidPath, other, consent)).status, 409);
    assert.equal(await readPaid(other), undefined);
    assert.equal((await readPaid(guest)).paymentUrl, transfer.paymentUrl);
    assert.equal((await respond(paidBooking, guest, "confirm", true)).status, 403);
    assert.equal((await respond(paidBooking, host, "confirm")).status, 400);
    assert.equal((await respond(paidBooking, host, "confirm", false)).status, 400);
    assert.equal((await readPaid(guest)).bookingStatus, "pending");
    assert.equal((await respond(paidBooking, host, "confirm", true)).data.bookingStatus, "confirmed");
    assert.equal((await respond(paidBooking, host, "confirm", true)).data.bookingStatus, "confirmed");
    assert.deepEqual(notifications.filter(event => event.bookingId === paidBooking).map(event => event.kind), ["booking_request", "booking_confirmed"]);
    assert.equal(notifications.find(event => event.bookingId === paidBooking).priceRub, 2500);
    assert.equal((await request("DELETE", `${calendar}/${paid.id}/bookings/${paidBooking}`, guest)).status, 200);
    assert.equal((await readPaid(guest)).paymentUrl, undefined);
    assert.equal((await readPaid(guest)).paymentQr, undefined);

    const item = { id: randomUUID(), title: "Board announcement", body: "Meeting at 18:00" };
    const itemPath = `${board}/${item.id}`;
    assert.equal((await request("POST", board, other, item)).status, 403);
    assert.equal((await request("POST", board, host, item)).status, 201);
    assert.equal((await request("POST", board, host, item)).status, 201);
    assert.deepEqual((await request("GET", board)).data.announcements.map(({ id, body }) => [id, body]), [[item.id, item.body]]);
    assert.deepEqual((await request("GET", board, null, undefined, guest)).data.announcements, []);
    assert.equal((await request("PATCH", itemPath, guest, { title: "Changed", body: "Changed" })).status, 403);
    assert.equal((await request("PATCH", itemPath, host, { title: item.title, body: "Meeting at 19:00" })).status, 200);
    assert.equal((await request("GET", board)).data.announcements[0].body, "Meeting at 19:00");
    assert.equal((await request("DELETE", itemPath, other)).status, 403);
    assert.equal((await request("DELETE", itemPath, host)).status, 200);
    assert.deepEqual((await request("GET", board)).data.announcements, []);
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    try { await query("ROLLBACK"); } finally { client.release(); await db.pool.end(); }
  }
});
