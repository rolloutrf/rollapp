import assert from "node:assert/strict";
import test from "node:test";
import {
  isTelegramChannelUrl,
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
