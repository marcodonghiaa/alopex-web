/**
 * Every table that goes into data.json, with a stable order for paging. All hold the user's own rows
 * except fx_rates, which is shared: it stays last, because the rows before it say which currencies
 * to include.
 */
export const EXPORT_TABLES = [
  { name: "accounts", order: ["uid"] },
  { name: "transactions", order: ["account_uid", "entry_reference"] },
  { name: "category_rules", order: ["id"] },
  { name: "cd_holdings", order: ["id"] },
  { name: "crypto_holdings", order: ["source", "asset_symbol"] },
  { name: "portfolio_holdings", order: ["broker_label", "isin"] },
  { name: "holding_trades", order: ["id"] },
  { name: "investment_events", order: ["id"] },
  { name: "crypto_snapshots", order: ["snapshot_date", "source", "asset_symbol"] },
  { name: "portfolio_snapshots", order: ["snapshot_date", "isin"] },
  { name: "net_worth_snapshots", order: ["id"] },
  { name: "net_worth_history", order: ["snapshot_date"] },
  { name: "net_worth_reconstructed", order: ["snapshot_date", "source"] },
  { name: "spend_history", order: ["month", "category"] },
  { name: "category_budgets", order: ["category", "month"] },
  { name: "splitwise_balances", order: ["group_name", "person", "currency"] },
  { name: "splitwise_expenses", order: ["id"] },
  { name: "splitwise_review", order: ["id"] },
  { name: "recurring_streams", order: ["stream_key"] },
  { name: "subscription_billing_overrides", order: ["creditor_name"] },
  { name: "payer_links", order: ["payer_key"] },
  { name: "user_categories", order: ["name"] },
  { name: "merchant_aliases", order: ["source_name", "amount"] },
  { name: "transfer_pairs", order: ["id"] },
  { name: "payment_shares", order: ["account_uid", "entry_reference", "person_key"] },
  { name: "payback_uses", order: ["id"] },
  { name: "coinbase_unpriced", order: ["asset_symbol"] },
  { name: "fx_rates", order: ["date", "currency"] },
] as const;

export type ExportTableName = (typeof EXPORT_TABLES)[number]["name"];
export type ExportRow = Record<string, unknown>;
export type ExportData = Record<ExportTableName, Array<ExportRow>>;
