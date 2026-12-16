import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { facebookProfileKey } from "./contact-avatars.js";

const webpPrefix = "data:image/webp;base64,";
let snapshot;

export async function readVerifiedFacebookAvatars() {
  const file = process.env.ROLLAPP_VERIFIED_FACEBOOK_AVATARS_FILE;
  if (!file) return null;

  try {
    const { ino, mtimeMs, size } = await stat(file);
    const version = `${ino}:${mtimeMs}:${size}`;
    if (snapshot?.file !== file || snapshot.version !== version) {
      const images = readFile(file, "utf8").then(source => new Map(
        Object.entries(JSON.parse(source)).flatMap(([key, value]) => {
          if (typeof value !== "string" || !value.startsWith(webpPrefix)) return [];
          const body = Buffer.from(value.slice(webpPrefix.length), "base64");
          if (body.toString("ascii", 0, 4) !== "RIFF" || body.toString("ascii", 8, 12) !== "WEBP") return [];
          const etag = `"${createHash("sha256").update(body).digest("base64url").slice(0, 32)}"`;
          return [[key, { body, mimeType: "image/webp", etag }]];
        }),
      ));
      snapshot = { file, version, images };
    }
    return await snapshot.images;
  } catch {
    return null;
  }
}

export function verifiedFacebookAvatar(images, profileUrl) {
  return images?.get(facebookProfileKey(profileUrl));
}
