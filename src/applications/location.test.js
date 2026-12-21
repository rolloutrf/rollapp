import { spherePageUrl } from "../../shared/modules/shell/sphere-page-urls.js";
import assert from "node:assert/strict";
import test from "node:test";
import { PLATFORM_HOST, SPHERE_APPLICATIONS } from "../../shared/modules/shell/applications.js";
import { applicationRedirect, platformLink, sharePageUrl, sphereLink } from "./location.js";
import { APP_REALITY_PATH } from "../modules/shell/app-routing.js";

test("sphere roots, deep links and service switches keep the destination query and anchor", () => {
  for (const [application, { host, home }] of Object.entries(SPHERE_APPLICATIONS)) {
    const state = { application, hostname: host, pathname: "/", search: "?tab=detail", hash: "#section" };
    const path = `${home}${state.search}${state.hash}`;
    assert.equal(applicationRedirect(state), null);
    assert.equal(applicationRedirect({ ...state, pathname: home }), null);
    assert.equal(applicationRedirect({ ...state, pathname: home, hostname: PLATFORM_HOST, application: null }), `https://${host}${spherePageUrl(path, application)}`);
    assert.equal(applicationRedirect({ ...state, pathname: home, hostname: PLATFORM_HOST, application: null, telegram: true }), null);
    assert.equal(sphereLink(path, { hostname: PLATFORM_HOST }), `https://${host}${spherePageUrl(path, application)}`);
    assert.equal(sphereLink(path, { hostname: "localhost" }), path);
    assert.equal(platformLink("/app/planning", { hostname: host }), `https://${PLATFORM_HOST}${spherePageUrl("/app/planning")}`);
    assert.equal(applicationRedirect({ ...state, pathname: "/login", search: `?next=${encodeURIComponent(path)}`, hash: "" }),
      `https://${PLATFORM_HOST}/api/auth/sphere-session?next=${encodeURIComponent(path)}`);
  }
});

test("copied links resolve to the right host and keep the account name", () => {
  const host = SPHERE_APPLICATIONS.wishlist.host;
  const location = { hostname: host, origin: `https://${host}` };
  assert.equal(decodeURI(sharePageUrl("/gordeev/calendar/book", location)),
    `https://${PLATFORM_HOST}/gordeev/календарь/запись`);
  assert.equal(decodeURI(sharePageUrl("/app/spheres/health?tab=sleep&owner=gordeev", location)),
    `https://${SPHERE_APPLICATIONS.health.host}/сон?владелец=gordeev`);
  assert.equal(decodeURI(sharePageUrl("/s/opaque-token", location)),
    `https://${host}/поделиться/opaque-token`);
});

test("the public scene stays on the platform and is reachable from every standalone sphere", () => {
  const path = { pathname: APP_REALITY_PATH, search: "", hash: "" };
  const platformScene = `https://${PLATFORM_HOST}${encodeURI("/реальность")}`;
  assert.equal(applicationRedirect({ ...path, hostname: PLATFORM_HOST, application: null }), null);
  assert.equal(platformLink(APP_REALITY_PATH, { hostname: PLATFORM_HOST }), APP_REALITY_PATH);
  for (const [application, { host: hostname }] of Object.entries(SPHERE_APPLICATIONS)) {
    assert.equal(platformLink(APP_REALITY_PATH, { hostname }), platformScene);
    assert.equal(applicationRedirect({ ...path, application, hostname }), platformScene);
  }
});
