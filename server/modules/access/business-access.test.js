import assert from "node:assert/strict";
import test from "node:test";
import { resolveSphereShareOwner } from "./business-access.js";

const owner = { id: "owner", username: "owner", account_type: "personal", enabled_spheres: ["career"] };
const consultant = { id: "viewer", username: "viewer", account_type: "business", business_category: "career-consultant" };

test("an owner opens contacts through either route when Career is enabled", async () => {
  const query = () => assert.fail("Owner checks should use the session account");
  for (const sphere of ["career", "contacts"]) {
    assert.deepEqual(await resolveSphereShareOwner(query, owner, "", sphere, "contacts"), { owner, isOwner: true });
    const disabled = await resolveSphereShareOwner(query, { ...owner, enabled_spheres: [] }, "", sphere, "contacts");
    assert.equal(disabled.status, 403);
    assert.equal(disabled.code, "SPHERE_DISABLED");
  }
});

test("shared contacts use Career for profile availability and Contacts for the original grant", async () => {
  let grant = false;
  let enabled = true;
  const query = async (sql, parameters) => {
    if (sql.includes("u.username=$1")) {
      assert.deepEqual(parameters, [owner.username]);
      return { rowCount: 1, rows: [owner] };
    }
    if (sql.includes("ANY(u.enabled_spheres)")) {
      assert.deepEqual(parameters, [owner.id, "career"]);
      return enabled ? { rowCount: 1, rows: [owner] } : { rowCount: 0, rows: [] };
    }
    assert.match(sql, /FROM sphere_section_shares/u);
    assert.deepEqual(parameters, [owner.id, consultant.id, "contacts", "contacts"]);
    return { rowCount: Number(grant) };
  };

  const access = (viewer) => resolveSphereShareOwner(query, viewer, owner.username, "career", "contacts");
  assert.equal((await access(consultant)).code, "SPHERE_SHARE_REQUIRED");
  grant = true;
  assert.deepEqual(await access(consultant), { owner, isOwner: false });
  assert.equal((await access({ ...consultant, business_category: "doctor" })).code, "BUSINESS_CATEGORY_SCOPE");
  assert.equal((await access({ id: consultant.id, username: consultant.username, account_type: "personal" })).code, "BUSINESS_ACCOUNT_REQUIRED");
  enabled = false;
  assert.equal((await access(consultant)).status, 404);
});
