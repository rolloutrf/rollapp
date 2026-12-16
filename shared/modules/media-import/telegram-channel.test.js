import assert from "node:assert/strict";
import test from "node:test";
import {
  isTelegramAvatarCdnUrl,
  isTelegramChannelAvatarUrl,
  isTelegramChannelUrl,
  telegramChannelAvatarPath,
  telegramChannelAvatarUrl,
  telegramChannelHandle,
  telegramChannelUrl,
} from "./telegram-channel.js";

test("recognizes public Telegram channel links and returns their canonical address", () => {
  const examples = [
    ["https://t.me/productanddot", "productanddot"],
    ["http://www.telegram.me/DevSpotting/", "DevSpotting"],
    ["https://t.me/s/kozakdigital?before=100", "kozakdigital"],
  ];

  for (const [value, handle] of examples) {
    assert.equal(telegramChannelHandle(value), handle);
    assert.equal(isTelegramChannelUrl(value), true);
    assert.equal(telegramChannelUrl(value), `https://t.me/${handle}`);
  }
});

test("rejects Telegram actions, private invites, posts and lookalike hosts", () => {
  const rejected = [
    "https://t.me/share/url?url=https://example.com",
    "https://t.me/+privateInvite",
    "https://t.me/joinchat/privateInvite",
    "https://t.me/channel_name/42",
    "https://t.me/c/123/42",
    "https://t.me/abcd",
    "https://t.me.evil.example/channel_name",
    "ftp://t.me/channel_name",
    "not a url",
  ];

  for (const value of rejected) {
    assert.equal(telegramChannelHandle(value), "", value);
    assert.equal(isTelegramChannelUrl(value), false, value);
    assert.equal(telegramChannelUrl(value), "", value);
  }
});

test("builds case-insensitive avatar addresses from validated channel handles", () => {
  assert.equal(telegramChannelAvatarPath("DevSpotting"), "/api/media/telegram-avatar/devspotting");
  assert.equal(telegramChannelAvatarUrl("DevSpotting"), "https://t.me/i/userpic/320/devspotting.jpg");
  for (const value of ["share", "channel/42", "foo?@bar", "t.me", "", undefined]) {
    assert.equal(telegramChannelAvatarPath(value), "");
    assert.equal(telegramChannelAvatarUrl(value), "");
  }
});

test("distinguishes Telegram-managed photos from custom images and unsafe CDN redirects", () => {
  assert(isTelegramChannelAvatarUrl("https://t.me/i/userpic/320/DevSpotting.jpg"));
  assert(isTelegramAvatarCdnUrl("https://cdn4.telesco.pe/file/avatar.jpg"));
  assert(isTelegramAvatarCdnUrl("https://cdn1.cdn-telegram.org/file/avatar.jpg"));
  for (const value of [
    "https://site.example/file/avatar.jpg",
    "https://cdn4.telesco.pe.evil.example/file/avatar.jpg",
    "https://cdn4.telesco.pe/other/path",
    "http://cdn4.telesco.pe/file/avatar.jpg",
    "https://cdn4.telesco.pe:8443/file/avatar.jpg",
    "https://user@cdn4.telesco.pe/file/avatar.jpg",
    "/api/media/custom-upload",
  ]) {
    assert.equal(isTelegramAvatarCdnUrl(value), false, value);
    assert.equal(isTelegramChannelAvatarUrl(value), false, value);
  }
});
