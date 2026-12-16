import { readFile } from "node:fs/promises";
import { facebookProfileKey } from "./contact-avatars.js";

const groupLabel = /(?:^|[^\p{L}\p{N}])(?:group|группа|community|сообщество|club|клуб|fan[\s-]+page|connected\s+page)(?=$|[^\p{L}\p{N}])/iu;
const facebookGroupPath = /^\/(?:(?:groups|communities|share\/g)(?:\/|$)|groups?\.php(?:\/|$))/iu;
const facebookPagePath = /^\/(?:pages|pg|business|events|marketplace)(?:\/|$)/iu;
const profileActionLabel = /^(?:редактировать профиль|edit profile)$/iu;
const organizationLabel = /(?:^|[^\p{L}\p{N}])(?:university|museum|theatre|theater|foundation|association|restaurant|clinic|magazine|llc|pvt\s+ltd|университет|музей|театр|кинотеатр|академия|ассоциация|клиника|ресторан|издательство|гостиница|киностудия|ооо|тов|тоо)(?=$|[^\p{L}\p{N}])/iu;

const knownPageProfiles = new Set(["u:thinkwithgoogleru"]);

function facebookUrl(value) {
  try {
    const url = new URL(value, "https://www.facebook.com");
    const host = url.hostname;
    return url.origin !== "null" && ["https:", "http:"].includes(url.protocol)
      && (host === "facebook.com" || host.endsWith(".facebook.com") || host === "fb.com" || host === "www.fb.com")
      ? url : null;
  } catch {
    return null;
  }
}

function matchesFacebookPath(value, pattern) {
  const url = facebookUrl(value);
  if (!url) return false;
  try {
    return pattern.test(decodeURIComponent(url.pathname));
  } catch {
    return false;
  }
}

export function isFacebookGroup({ url, name }) {
  return matchesFacebookPath(url, facebookGroupPath) || groupLabel.test(name);
}

export function isNonPersonFacebookAccount(node, exclusions) {
  const profile = facebookProfileKey(node.url);
  return Boolean(exclusions?.has(node.sourceKey ?? node.id)
    || (profile && (knownPageProfiles.has(profile) || exclusions?.has(profile)))
    || isFacebookGroup(node)
    || matchesFacebookPath(node.url, facebookPagePath)
    || profileActionLabel.test(node.name?.trim())
    || organizationLabel.test(node.name));
}

export function isNonPersonFacebookContact(contact, reviewedProfiles) {
  if (reviewedProfiles?.has(`contact-card:${contact.id}`)) return true;
  const urls = contact.links.map((link) => link?.url)
    .filter((url) => typeof url === "string" && /^https?:\/\//iu.test(url) && facebookUrl(url));
  // A personal profile can be saved together with its organization's page.
  return urls.length > 0 && urls.every((url) => isNonPersonFacebookAccount({ name: contact.name, url }, reviewedProfiles));
}

export async function loadReviewedFacebookNonPersonProfiles(file = process.env.ROLLAPP_FACEBOOK_NON_PERSON_FILE) {
  if (!file) return new Set();
  const profiles = JSON.parse(await readFile(file, "utf8"));
  if (!Array.isArray(profiles) || !profiles.every((profile) => typeof profile === "string" && /^(?:u:[a-z0-9.-]+|id:\d+|contact-card:[a-z0-9_-]+)$/u.test(profile))) {
    throw new Error("Invalid reviewed Facebook organization list");
  }
  return new Set(profiles.map((profile) => profile.replace(/^u:(\d+)$/u, "id:$1")));
}
