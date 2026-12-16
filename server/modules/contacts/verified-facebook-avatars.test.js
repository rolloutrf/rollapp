import assert from "node:assert/strict";
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import sharp from "sharp";
import { readVerifiedFacebookAvatars, verifiedFacebookAvatar } from "./verified-facebook-avatars.js";

test("loads local photos by Facebook identity and refreshes an atomically replaced cache", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "rollapp-verified-avatars-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const path = join(folder, "verified.json");
  const variable = "ROLLAPP_VERIFIED_FACEBOOK_AVATARS_FILE";
  const previous = process.env[variable];
  t.after(() => {
    if (previous === undefined) delete process.env[variable];
    else process.env[variable] = previous;
  });

  process.env[variable] = path;
  assert.equal(await readVerifiedFacebookAvatars(), null);

  const original = await sharp({
    create: { width: 2, height: 2, channels: 3, background: "#325781" },
  }).webp().toBuffer();
  const image = `data:image/webp;base64,${original.toString("base64")}`;
  await writeFile(path, JSON.stringify({ "id:12345": image, "u:invalid": "data:image/webp;base64,AAAA" }));
  const photos = await readVerifiedFacebookAvatars();
  const match = verifiedFacebookAvatar(photos, "https://m.facebook.com/people/Test-Contact/12345/");
  assert.deepEqual(match.body, original);
  assert.equal(match.mimeType, "image/webp");
  assert.match(match.etag, /^"[a-zA-Z0-9_-]+"$/u);
  assert.equal(verifiedFacebookAvatar(photos, "https://www.facebook.com/invalid"), undefined);
  assert.equal(verifiedFacebookAvatar(photos, "https://www.facebook.com/profile.php?id=98765"), undefined);
  assert.equal(verifiedFacebookAvatar(photos, "https://another.example/profile.php?id=12345"), undefined);

  const replacement = join(folder, "replacement.json");
  await writeFile(replacement, JSON.stringify({ "id:98765": image }));
  await rename(replacement, path);
  const updated = await readVerifiedFacebookAvatars();
  assert.equal(verifiedFacebookAvatar(updated, "https://facebook.com/profile.php?id=12345"), undefined);
  assert.deepEqual(verifiedFacebookAvatar(updated, "https://facebook.com/98765").body, original);
});
