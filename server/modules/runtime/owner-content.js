import { z } from "zod";

// The web editor may omit the condition. MCP always supplies the revision from
// get_document, including an explicit null when creating the first version.
export async function saveOwnerContent(query, sphere, userId, section, contentJson, expectedUpdatedAt) {
  const table = { identity: "identity_content", career: "career_content" }[sphere];
  if (!table) throw new Error("Unknown document owner");
  const values = [userId, section, contentJson];
  const returning = "RETURNING content_json,updated_at";
  if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== null) {
    const timestamp = z.iso.datetime().parse(expectedUpdatedAt);
    return query(`UPDATE ${table} SET content_json=$3,
      updated_at=GREATEST(statement_timestamp(), updated_at + interval '1 millisecond')
      WHERE user_id=$1 AND section=$2 AND date_trunc('milliseconds',updated_at)=$4::timestamptz
      ${returning}`, [...values, timestamp]);
  }
  const action = expectedUpdatedAt === null ? "NOTHING"
    : `UPDATE SET content_json=EXCLUDED.content_json,
       updated_at=GREATEST(statement_timestamp(), ${table}.updated_at + interval '1 millisecond')`;
  return query(`INSERT INTO ${table} (user_id,section,content_json,updated_at)
       VALUES ($1,$2,$3,CURRENT_TIMESTAMP)
       ON CONFLICT (user_id,section) DO ${action}
       ${returning}`, values);
}
