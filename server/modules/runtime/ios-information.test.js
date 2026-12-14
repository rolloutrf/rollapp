import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import express from "express";
import information from "../../../shared/modules/runtime/ios-information.json" with { type: "json" };
import { registerIosInformation } from "./ios-information.js";

async function start(t, production, changes = {}) {
  const app = express();
  registerIosInformation(app, {
    production,
    content: { ...information, ...changes },
    template: new URL("../../../ios-information.html", import.meta.url),
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  return (path, method = "GET") => fetch(`http://127.0.0.1:${server.address().port}/ios/${path}`, { method, redirect: "error" });
}

test("iOS documents are readable without login, scripts, cookies, or any app shell", async t => {
  const request = await start(t, false);
  for (const page of ["privacy", "support"]) {
    const response = await request(page);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /text\/html; charset=utf-8/);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("set-cookie"), null);
    assert.match(response.headers.get("content-security-policy"), /default-src 'none'/);
    const html = await response.text();
    assert.ok(html.includes(`<h1>${information[page].title}</h1>`));
    assert.ok(html.includes(`href="mailto:${information.email}"`));
    assert.ok(html.includes(`href="/ios/${page === "privacy" ? "support" : "privacy"}"`));
    assert.doesNotMatch(html, /<script|id="root"|{{/);
    assert.equal((await request(page, "HEAD")).status, 200);
  }
  assert.equal((await request("support", "POST")).status, 404);
  assert.equal((await request("other")).status, 404);
});

test("production withholds draft privacy information even if a preview is requested", async t => {
  for (const settings of [{ privacyApproved: false, publisher: "Publisher" }, { privacyApproved: true, publisher: " " }]) {
    const request = await start(t, true, settings);
    assert.equal((await request("privacy?preview=true")).status, 404);
    const support = await request("support");
    assert.equal(support.status, 200);
    assert.doesNotMatch(await support.text(), /href="\/ios\/privacy"/);
  }
});

test("approved production edition escapes publisher text and links both pages", async t => {
  const request = await start(t, true, { privacyApproved: true, publisher: 'A & B <script>"$&"' });
  const privacy = await request("privacy");
  assert.equal(privacy.status, 200);
  const html = await privacy.text();
  assert.match(html, /A &amp; B &lt;script&gt;&quot;\$&amp;&quot;/);
  assert.doesNotMatch(html, /Предварительная редакция|<script/);
  assert.match(await (await request("support")).text(), /href="\/ios\/privacy"/);
});
