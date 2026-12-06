import { randomUUID } from "node:crypto";
import { RollsError } from "../payments/rolls.js";
import { ROLLS_MAX_BALANCE } from "../../../shared/modules/payments/rolls.js";

export const fundraiserAccountsSchema = `
  CREATE TABLE IF NOT EXISTS wish_group_fundraiser_reserves (
    id TEXT PRIMARY KEY,
    fundraiser_id TEXT NOT NULL REFERENCES wish_group_fundraisers(id),
    contribution_id TEXT UNIQUE REFERENCES wish_group_contributions(transaction_id),
    kind TEXT NOT NULL DEFAULT 'reserve' CHECK (kind IN ('reserve','release')),
    amount BIGINT NOT NULL CHECK (amount BETWEEN 1 AND 1000000000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (kind='reserve' OR contribution_id IS NULL)
  );
  CREATE INDEX IF NOT EXISTS idx_fundraiser_reserves_fundraiser
    ON wish_group_fundraiser_reserves(fundraiser_id);
`;

export async function hasFundraiserAccountsSchema(client) {
  const { rows: [row] } = await client.query(
    "SELECT to_regclass('wish_group_fundraiser_reserves') IS NOT NULL AS installed",
  );
  return row.installed;
}

export async function requireFundraiserAccountsSchema(client) {
  if (!await hasFundraiserAccountsSchema(client)) {
    throw new RollsError("Для счетов сборов требуется обновление базы данных", "FUNDRAISING_ACCOUNTS_SCHEMA_REQUIRED", 503);
  }
}

export const fundraiserReserveTotals = `
  SELECT fundraiser_id, SUM(CASE kind WHEN 'reserve' THEN amount ELSE -amount END) AS balance
  FROM wish_group_fundraiser_reserves GROUP BY fundraiser_id
`;

export function fundraiserAccountFromRow(row) {
  const balance = Number(row.balance ?? 0);
  const raised = Number(row.raised);
  const target = Number(row.target);
  const funded = balance === target && balance === raised && target > 0 && !row.accepting;
  const archived = row.group_id === null;
  return {
    id: row.id, title: row.title, target, raised, balance,
    legacyAmount: archived ? 0 : raised - balance,
    status: funded ? "funded" : archived ? "archived" : raised >= target ? "awaiting_funds" : row.accepting ? "collecting" : "paused",
    card: funded ? { id: `TEST-${row.id}`, provider: "emulator" } : null,
  };
}

export async function readFundraiserAccounts(client, ownerId, fundraiserId = null) {
  const { rows } = await client.query(`
    SELECT f.id,f.group_id,f.title,f.target,f.accepting,COALESCE(contributions.raised,0) AS raised,
      COALESCE(reserves.balance,0) AS balance
    FROM wish_group_fundraisers f
    LEFT JOIN LATERAL (
      SELECT SUM(t.amount) AS raised FROM wish_group_contributions c
      JOIN roll_transactions t ON t.id=c.transaction_id WHERE c.fundraiser_id=f.id
    ) contributions ON TRUE
    LEFT JOIN LATERAL (
      SELECT SUM(CASE r.kind WHEN 'reserve' THEN r.amount ELSE -r.amount END) AS balance
      FROM wish_group_fundraiser_reserves r WHERE r.fundraiser_id=f.id
    ) reserves ON TRUE
    WHERE f.owner_id=$1 AND ($2::text IS NULL OR f.id=$2)
    ORDER BY f.created_at DESC,f.id DESC
  `, [ownerId, fundraiserId]);
  return rows.map(fundraiserAccountFromRow);
}

// New contributions post from the sender directly to the reserve. Only legacy
// contributions require a debit from the owner's general wallet.
export async function reserveFundraiserRolls(client, { fundraiserId, ownerId, amount, contributionId = null }) {
  if (contributionId === null) {
    const debit = await client.query(
      "UPDATE roll_wallets SET balance=balance-$1 WHERE user_id=$2 AND balance >= $1 RETURNING user_id", [amount, ownerId],
    );
    if (!debit.rowCount) throw new RollsError("На кошельке недостаточно роллов для зачисления на счёт сбора", "INSUFFICIENT_ROLLS", 409);
  }
  await client.query(
    "INSERT INTO wish_group_fundraiser_reserves (id,fundraiser_id,contribution_id,amount) VALUES ($1,$2,$3,$4)",
    [randomUUID(), fundraiserId, contributionId, amount],
  );
}

export async function closeFundedFundraiser(client, account) {
  if (account.raised === account.target && account.balance === account.target) {
    await client.query("UPDATE wish_group_fundraisers SET accepting=FALSE WHERE id=$1 AND accepting", [account.id]);
  }
}

export async function releaseArchivedFundraiserRolls(client, ownerId, id) {
  const found = await client.query("SELECT id FROM wish_group_fundraisers WHERE id=$1 AND owner_id=$2 FOR UPDATE", [id, ownerId]);
  if (!found.rowCount) throw new RollsError("Счёт сбора не найден", "FUNDRAISER_NOT_FOUND", 404);
  const [account] = await readFundraiserAccounts(client, ownerId, id);
  if (account.status !== "archived") throw new RollsError("Возврат доступен для расформированного сбора без карты", "FUNDRAISER_NOT_ARCHIVED", 409);
  if (!account.balance) return account;
  const credit = await client.query(
    "UPDATE roll_wallets SET balance=balance+$1 WHERE user_id=$2 AND balance <= $3 RETURNING user_id",
    [account.balance, ownerId, ROLLS_MAX_BALANCE - account.balance],
  );
  if (!credit.rowCount) throw new RollsError("Кошелёк достиг лимита", "BALANCE_LIMIT", 409);
  await client.query(
    "INSERT INTO wish_group_fundraiser_reserves (id,fundraiser_id,kind,amount) VALUES ($1,$2,'release',$3)",
    [randomUUID(), id, account.balance],
  );
  return { ...account, balance: 0 };
}
