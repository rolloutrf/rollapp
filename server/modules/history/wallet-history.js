import { formatTon } from "../../../shared/modules/payments/ton.js";
import { readMarketplaceOrderAttention } from "./marketplace-order-attention.js";
import { ensureRollWallet, RollsError } from "../payments/rolls.js";
import { readRollAccountingSources, readRollBalanceBreakdown, rollWalletEntries } from "../payments/roll-accounting.js";
import { readFundraiserAccounts, requireFundraiserAccountsSchema } from "../wishlist/fundraiser-accounts.js";

export const fundraiserAccountDirections = {
  fundraiser_reserve: "incoming",
  fundraiser_release: "outgoing",
};

function rollTransactionFromRow(row) {
  return {
    id: row.id,
    kind: row.kind,
    direction: row.direction,
    amount: Number(row.amount),
    note: row.kind === "ton_topup" ? `${formatTon(String(row.note))} TON` : row.note,
    wishTitle: row.kind === "wish_reward" ? row.subject : null,
    ...(["fundraiser_reserve", "fundraiser_release"].includes(row.kind) && { fundraiserTitle: row.subject }),
    ...(["purchase", "refund", "market_reserve", "market_refund", "market_sale"].includes(row.kind) && { productTitle: row.subject }),
    createdAt: row.created_at,
    person: row.kind === "transfer" ? {
      id: row.person_id,
      name: row.person_name,
      username: row.person_username,
      avatarUrl: row.person_avatar_url,
    } : null,
  };
}

export async function readRollWallet(client, userId, { offset = 0, limit = 30, initialize = true } = {}) {
  if (initialize) await ensureRollWallet(client, userId);
  const wallet = await client.query("SELECT balance FROM roll_wallets WHERE user_id=$1", [userId]);
  const sources = await readRollAccountingSources(client);
  const balances = await readRollBalanceBreakdown(client, userId, sources);
  const orderAttention = sources.marketplace ? await readMarketplaceOrderAttention(client, userId) : [];
  const history = await client.query(
    `SELECT h.*,u.name AS person_name,u.username AS person_username,u.avatar_url AS person_avatar_url
     FROM (${rollWalletEntries(sources)}) h
     LEFT JOIN users u ON h.kind='transfer' AND u.id=h.person_id
     WHERE h.account_id=$1
     ORDER BY h.created_at DESC,h.id DESC LIMIT $2 OFFSET $3`,
    [userId, limit + 1, offset],
  );
  return {
    balance: wallet.rowCount ? Number(wallet.rows[0].balance) : null,
    balances,
    fundraiserAccounts: sources.fundraiserAccounts ? await readFundraiserAccounts(client, userId) : [],
    orderAttention,
    transactions: history.rows.slice(0, limit).map(rollTransactionFromRow),
    nextOffset: history.rowCount > limit ? offset + limit : null,
  };
}

export async function readFundraiserRollHistory(client, userId, fundraiserId, { offset = 0, limit = 30 } = {}) {
  await requireFundraiserAccountsSchema(client);
  const { rows: [account] } = await client.query(
    "SELECT id FROM wish_group_fundraisers WHERE owner_id=$1 AND id=$2", [userId, fundraiserId],
  );
  if (!account) throw new RollsError("Счёт сбора не найден", "FUNDRAISER_NOT_FOUND", 404);
  const { rows } = await client.query(`
    SELECT 'fundraiser:' || r.id AS id,'fundraiser_' || r.kind AS kind,r.amount,'' AS note,
           f.title AS subject,r.created_at
    FROM wish_group_fundraiser_reserves r
    JOIN wish_group_fundraisers f ON f.id=r.fundraiser_id
    WHERE f.owner_id=$1 AND r.fundraiser_id=$2
    ORDER BY r.created_at DESC,r.id DESC LIMIT $3 OFFSET $4`,
  [userId, fundraiserId, limit + 1, offset]);
  return {
    transactions: rows.slice(0, limit).map(row => rollTransactionFromRow({ ...row, direction: fundraiserAccountDirections[row.kind] })),
    nextOffset: rows.length > limit ? offset + limit : null,
  };
}
