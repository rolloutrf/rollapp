import test from "node:test";
import assert from "node:assert/strict";
import { publicSessionSlot } from "./profile-publications.js";

test("only the owner and the booked participant can see a taken slot", () => {
  const row = {
    id: "slot", title: "Сессия", starts_at: "2026-11-07T09:00:00Z", ends_at: "2026-11-07T10:00:00Z",
    booking_id: "booking", booking_status: "pending", booking_created_at: "2026-11-01T09:00:00Z",
    guest_id: "guest", guest_name: "Участник", guest_avatar_url: "/api/media/avatar",
  };
  assert.equal(publicSessionSlot(row, { isOwner: false }), null);
  assert.equal(publicSessionSlot(row, { viewerId: "other", isOwner: false }), null);
  const guest = publicSessionSlot(row, { viewerId: "guest", isOwner: false });
  assert.equal(guest.bookingId, "booking");
  assert.equal(guest.bookingStatus, "pending");
  assert.equal(guest.requestedAt, "2026-11-01T09:00:00Z");
  assert.equal(guest.bookedByMe, true);
  assert.equal(guest.guestName, undefined);
  const owner = publicSessionSlot(row, { viewerId: "host", isOwner: true });
  assert.equal(owner.guestName, "Участник");
  assert.equal(owner.guestAvatarUrl, "/api/media/avatar");
  assert.equal(owner.guest_id, undefined);
  const free = publicSessionSlot({ ...row, booking_id: null, guest_id: null }, { isOwner: false });
  assert.equal(free.bookedByMe, false);
  assert.equal(free.bookingId, null);
  assert.equal(free.title, row.title);
  assert.equal(free.priceRub, null);
});

test("the advertised price is public and transfer instructions require an active booking or ownership", () => {
  const available = {
    id: "slot", title: "Консультация", price_rub: 2500,
    payment_url: "https://qr.nspk.ru/test", payment_qr: "private QR image",
  };
  for (const viewerId of [undefined, "guest", "another"]) {
    const slot = publicSessionSlot(available, { viewerId, isOwner: false });
    assert.equal(slot.priceRub, 2500);
    assert.equal(Object.hasOwn(slot, "paymentUrl"), false);
    assert.equal(Object.hasOwn(slot, "paymentQr"), false);
  }
  for (const booking_status of ["pending", "confirmed"]) {
    const taken = { ...available, booking_id: "booking", guest_id: "guest", booking_status };
    assert.equal(publicSessionSlot(taken, { viewerId: "another", isOwner: false }), null);
    for (const access of [{ viewerId: "guest", isOwner: false }, { viewerId: "host", isOwner: true }]) {
      const slot = publicSessionSlot(taken, access);
      assert.equal(slot.priceRub, 2500);
      assert.equal(slot.paymentUrl, available.payment_url);
      assert.equal(slot.paymentQr, available.payment_qr);
      const summary = publicSessionSlot(taken, { ...access, summary: true });
      assert.equal(summary.priceRub, 2500);
      assert.equal(summary.bookingId, taken.booking_id);
      assert.equal(Object.hasOwn(summary, "paymentUrl"), false);
      assert.equal(Object.hasOwn(summary, "paymentQr"), false);
    }
  }
});
