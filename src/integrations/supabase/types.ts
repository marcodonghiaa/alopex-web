export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5";
  };
  public: {
    Tables: {
      accounts: {
        Row: {
          account_type: string | null;
          bank_country: string | null;
          bank_logo: string | null;
          bank_name: string | null;
          consent_valid_until: string | null;
          created_at: string | null;
          currency: string;
          iban: string | null;
          identification_hash: string | null;
          label: string | null;
          manual: boolean;
          sync_error: string | null;
          sync_error_at: string | null;
          uid: string;
          user_id: string;
        };
        Insert: {
          account_type?: string | null;
          bank_country?: string | null;
          bank_logo?: string | null;
          bank_name?: string | null;
          consent_valid_until?: string | null;
          created_at?: string | null;
          currency: string;
          iban?: string | null;
          identification_hash?: string | null;
          label?: string | null;
          manual?: boolean;
          sync_error?: string | null;
          sync_error_at?: string | null;
          uid: string;
          user_id: string;
        };
        Update: {
          account_type?: string | null;
          bank_country?: string | null;
          bank_logo?: string | null;
          bank_name?: string | null;
          consent_valid_until?: string | null;
          created_at?: string | null;
          currency?: string;
          iban?: string | null;
          identification_hash?: string | null;
          label?: string | null;
          manual?: boolean;
          sync_error?: string | null;
          sync_error_at?: string | null;
          uid?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      category_rules: {
        Row: {
          created_at: string;
          id: string;
          match_field: string;
          match_mode: string;
          match_text: string;
          priority: number;
          set_category: string | null;
          set_flow_type: string | null;
          set_income_kind: string | null;
          set_transaction_type: string | null;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          match_field: string;
          match_mode?: string;
          match_text: string;
          priority?: number;
          set_category?: string | null;
          set_flow_type?: string | null;
          set_income_kind?: string | null;
          set_transaction_type?: string | null;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          match_field?: string;
          match_mode?: string;
          match_text?: string;
          priority?: number;
          set_category?: string | null;
          set_flow_type?: string | null;
          set_income_kind?: string | null;
          set_transaction_type?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      cd_holdings: {
        Row: {
          annual_rate: number;
          bank_label: string | null;
          created_at: string;
          currency: string;
          id: string;
          label: string;
          maturity_date: string;
          principal: number;
          start_date: string;
          user_id: string;
        };
        Insert: {
          annual_rate: number;
          bank_label?: string | null;
          created_at?: string;
          currency: string;
          id?: string;
          label: string;
          maturity_date: string;
          principal: number;
          start_date: string;
          user_id: string;
        };
        Update: {
          annual_rate?: number;
          bank_label?: string | null;
          created_at?: string;
          currency?: string;
          id?: string;
          label?: string;
          maturity_date?: string;
          principal?: number;
          start_date?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      coinbase_unpriced: {
        Row: {
          amount: number;
          asset_symbol: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          amount: number;
          asset_symbol: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          amount?: number;
          asset_symbol?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      crypto_holdings: {
        Row: {
          amount: number;
          asset_symbol: string;
          coingecko_id: string;
          created_at: string;
          name: string;
          source: string;
          user_id: string;
        };
        Insert: {
          amount: number;
          asset_symbol: string;
          coingecko_id: string;
          created_at?: string;
          name: string;
          source: string;
          user_id: string;
        };
        Update: {
          amount?: number;
          asset_symbol?: string;
          coingecko_id?: string;
          created_at?: string;
          name?: string;
          source?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      crypto_snapshots: {
        Row: {
          amount: number;
          asset_symbol: string;
          created_at: string;
          price_usd: number;
          snapshot_date: string;
          source: string;
          user_id: string;
          value_eur: number | null;
          value_usd: number;
        };
        Insert: {
          amount: number;
          asset_symbol: string;
          created_at?: string;
          price_usd: number;
          snapshot_date: string;
          source: string;
          user_id: string;
          value_eur?: number | null;
          value_usd: number;
        };
        Update: {
          amount?: number;
          asset_symbol?: string;
          created_at?: string;
          price_usd?: number;
          snapshot_date?: string;
          source?: string;
          user_id?: string;
          value_eur?: number | null;
          value_usd?: number;
        };
        Relationships: [
          {
            foreignKeyName: "crypto_snapshots_user_id_asset_symbol_source_fkey";
            columns: ["user_id", "asset_symbol", "source"];
            isOneToOne: false;
            referencedRelation: "crypto_holdings";
            referencedColumns: ["user_id", "asset_symbol", "source"];
          },
          {
            foreignKeyName: "crypto_snapshots_user_id_asset_symbol_source_fkey";
            columns: ["user_id", "asset_symbol", "source"];
            isOneToOne: false;
            referencedRelation: "v_crypto_latest";
            referencedColumns: ["user_id", "asset_symbol", "source"];
          },
        ];
      };
      fx_rates: {
        Row: {
          created_at: string;
          currency: string;
          date: string;
          rate_to_eur: number;
        };
        Insert: {
          created_at?: string;
          currency: string;
          date: string;
          rate_to_eur: number;
        };
        Update: {
          created_at?: string;
          currency?: string;
          date?: string;
          rate_to_eur?: number;
        };
        Relationships: [];
      };
      net_worth_history: {
        Row: {
          batch_id: string | null;
          bonds_eur: number;
          cash_eur: number;
          created_at: string;
          crypto_eur: number;
          liabilities_eur: number;
          other_eur: number;
          snapshot_date: string;
          stocks_eur: number;
          total_eur: number;
          user_id: string;
        };
        Insert: {
          batch_id?: string | null;
          bonds_eur?: number;
          cash_eur?: number;
          created_at?: string;
          crypto_eur?: number;
          liabilities_eur?: number;
          other_eur?: number;
          snapshot_date: string;
          stocks_eur?: number;
          total_eur: number;
          user_id: string;
        };
        Update: {
          batch_id?: string | null;
          bonds_eur?: number;
          cash_eur?: number;
          created_at?: string;
          crypto_eur?: number;
          liabilities_eur?: number;
          other_eur?: number;
          snapshot_date?: string;
          stocks_eur?: number;
          total_eur?: number;
          user_id?: string;
        };
        Relationships: [];
      };
      spend_history: {
        Row: {
          batch_id: string | null;
          category: string;
          created_at: string;
          month: string;
          spend_eur: number;
          user_id: string;
        };
        Insert: {
          batch_id?: string | null;
          category: string;
          created_at?: string;
          month: string;
          spend_eur: number;
          user_id: string;
        };
        Update: {
          batch_id?: string | null;
          category?: string;
          created_at?: string;
          month?: string;
          spend_eur?: number;
          user_id?: string;
        };
        Relationships: [];
      };
      net_worth_snapshots: {
        Row: {
          account_uid: string | null;
          amount: number;
          created_at: string | null;
          currency: string;
          eur_equivalent: number | null;
          id: number;
          snapshot_date: string;
          user_id: string;
        };
        Insert: {
          account_uid?: string | null;
          amount: number;
          created_at?: string | null;
          currency: string;
          eur_equivalent?: number | null;
          id?: never;
          snapshot_date: string;
          user_id: string;
        };
        Update: {
          account_uid?: string | null;
          amount?: number;
          created_at?: string | null;
          currency?: string;
          eur_equivalent?: number | null;
          id?: never;
          snapshot_date?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "net_worth_snapshots_account_uid_fkey";
            columns: ["account_uid"];
            isOneToOne: false;
            referencedRelation: "accounts";
            referencedColumns: ["uid"];
          },
          {
            foreignKeyName: "net_worth_snapshots_account_uid_fkey";
            columns: ["account_uid"];
            isOneToOne: false;
            referencedRelation: "v_bank_accounts_latest";
            referencedColumns: ["uid"];
          },
        ];
      };
      pending_bank_consents: {
        Row: {
          created_at: string;
          id: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      holding_trades: {
        Row: {
          created_at: string;
          currency: string | null;
          external_id: string | null;
          fee_eur: number;
          group_id: string | null;
          id: string;
          key: string;
          kind: string;
          note: string | null;
          price_eur: number;
          price_native: number | null;
          shares: number;
          side: string;
          source: string | null;
          tax_eur: number;
          trade_date: string;
          traded_at: string | null;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          currency?: string | null;
          external_id?: string | null;
          fee_eur?: number;
          group_id?: string | null;
          id?: string;
          key: string;
          kind: string;
          note?: string | null;
          price_eur: number;
          price_native?: number | null;
          shares: number;
          side: string;
          source?: string | null;
          tax_eur?: number;
          trade_date: string;
          traded_at?: string | null;
          user_id: string;
        };
        Update: {
          created_at?: string;
          currency?: string | null;
          external_id?: string | null;
          fee_eur?: number;
          group_id?: string | null;
          id?: string;
          key?: string;
          kind?: string;
          note?: string | null;
          price_eur?: number;
          price_native?: number | null;
          shares?: number;
          side?: string;
          source?: string | null;
          tax_eur?: number;
          trade_date?: string;
          traded_at?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      investment_events: {
        Row: {
          amount_eur: number;
          asset_kind: string | null;
          created_at: string;
          event_date: string;
          external_id: string | null;
          fee_eur: number;
          fx_rate: number | null;
          id: string;
          key: string | null;
          kind: string;
          note: string | null;
          occurred_at: string | null;
          orig_amount: number | null;
          orig_currency: string | null;
          raw_type: string;
          sender: string | null;
          shares: number | null;
          source: string | null;
          tax_eur: number;
          user_id: string;
        };
        Insert: {
          amount_eur: number;
          asset_kind?: string | null;
          created_at?: string;
          event_date: string;
          external_id?: string | null;
          fee_eur?: number;
          fx_rate?: number | null;
          id?: string;
          key?: string | null;
          kind: string;
          note?: string | null;
          occurred_at?: string | null;
          orig_amount?: number | null;
          orig_currency?: string | null;
          raw_type: string;
          sender?: string | null;
          shares?: number | null;
          source?: string | null;
          tax_eur?: number;
          user_id?: string;
        };
        Update: {
          amount_eur?: number;
          asset_kind?: string | null;
          created_at?: string;
          event_date?: string;
          external_id?: string | null;
          fee_eur?: number;
          fx_rate?: number | null;
          id?: string;
          key?: string | null;
          kind?: string;
          note?: string | null;
          occurred_at?: string | null;
          orig_amount?: number | null;
          orig_currency?: string | null;
          raw_type?: string;
          sender?: string | null;
          shares?: number | null;
          source?: string | null;
          tax_eur?: number;
          user_id?: string;
        };
        Relationships: [];
      };
      portfolio_holdings: {
        Row: {
          asset_type: string | null;
          broker_label: string;
          created_at: string;
          isin: string;
          name: string;
          shares: number;
          user_id: string;
          yahoo_symbol: string;
        };
        Insert: {
          asset_type?: string | null;
          broker_label?: string;
          created_at?: string;
          isin: string;
          name: string;
          shares: number;
          user_id: string;
          yahoo_symbol: string;
        };
        Update: {
          asset_type?: string | null;
          broker_label?: string;
          created_at?: string;
          isin?: string;
          name?: string;
          shares?: number;
          user_id?: string;
          yahoo_symbol?: string;
        };
        Relationships: [];
      };
      portfolio_snapshots: {
        Row: {
          created_at: string;
          currency: string;
          isin: string;
          price: number;
          snapshot_date: string;
          user_id: string;
          value_eur: number | null;
          value_native: number;
        };
        Insert: {
          created_at?: string;
          currency: string;
          isin: string;
          price: number;
          snapshot_date: string;
          user_id: string;
          value_eur?: number | null;
          value_native: number;
        };
        Update: {
          created_at?: string;
          currency?: string;
          isin?: string;
          price?: number;
          snapshot_date?: string;
          user_id?: string;
          value_eur?: number | null;
          value_native?: number;
        };
        Relationships: [
          {
            foreignKeyName: "portfolio_snapshots_user_id_isin_fkey";
            columns: ["user_id", "isin"];
            isOneToOne: false;
            referencedRelation: "portfolio_holdings";
            referencedColumns: ["user_id", "isin"];
          },
          {
            foreignKeyName: "portfolio_snapshots_user_id_isin_fkey";
            columns: ["user_id", "isin"];
            isOneToOne: false;
            referencedRelation: "v_portfolio_latest";
            referencedColumns: ["user_id", "isin"];
          },
        ];
      };
      push_subscriptions: {
        Row: {
          auth: string;
          created_at: string;
          endpoint: string;
          id: string;
          p256dh: string;
          user_id: string;
        };
        Insert: {
          auth: string;
          created_at?: string;
          endpoint: string;
          id?: string;
          p256dh: string;
          user_id: string;
        };
        Update: {
          auth?: string;
          created_at?: string;
          endpoint?: string;
          id?: string;
          p256dh?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      net_worth_reconstructed: {
        Row: {
          bonds_eur: number;
          cash_eur: number;
          created_at: string;
          crypto_eur: number;
          snapshot_date: string;
          source: string;
          stocks_eur: number;
          user_id: string;
        };
        Insert: {
          bonds_eur: number;
          cash_eur: number;
          created_at?: string;
          crypto_eur?: number;
          snapshot_date: string;
          source?: string;
          stocks_eur: number;
          user_id: string;
        };
        Update: {
          bonds_eur?: number;
          cash_eur?: number;
          created_at?: string;
          crypto_eur?: number;
          snapshot_date?: string;
          source?: string;
          stocks_eur?: number;
          user_id?: string;
        };
        Relationships: [];
      };
      merchant_aliases: {
        Row: {
          alias: string;
          amount: number | null;
          created_at: string;
          merchant_key: string | null;
          source_name: string;
          user_id: string;
        };
        Insert: {
          alias: string;
          amount?: number | null;
          created_at?: string;
          merchant_key?: string | null;
          source_name: string;
          user_id?: string;
        };
        Update: {
          alias?: string;
          amount?: number | null;
          created_at?: string;
          merchant_key?: string | null;
          source_name?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      payer_links: {
        Row: { contact: string; created_at: string; payer_key: string; user_id: string };
        Insert: { contact: string; created_at?: string; payer_key: string; user_id: string };
        Update: { contact?: string; created_at?: string; payer_key?: string; user_id?: string };
        Relationships: [];
      };
      payment_shares: {
        Row: {
          account_uid: string;
          amount: number;
          entry_reference: string;
          person: string;
          person_key: string;
          position: number;
          user_id: string;
        };
        Insert: {
          account_uid: string;
          amount: number;
          entry_reference: string;
          person: string;
          person_key?: never;
          position: number;
          user_id: string;
        };
        Update: {
          account_uid?: string;
          amount?: number;
          entry_reference?: string;
          person?: string;
          person_key?: never;
          position?: number;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "payment_shares_account_uid_entry_reference_fkey";
            columns: ["account_uid", "entry_reference"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["account_uid", "entry_reference"];
          },
        ];
      };
      payback_uses: {
        Row: {
          amount: number | null;
          amount_eur: number | null;
          bill_account: string | null;
          bill_ref: string | null;
          created_at: string;
          id: string;
          kind: string;
          payback_account: string | null;
          payback_amount: number | null;
          payback_currency: string | null;
          payback_ref: string | null;
          person_key: string | null;
          splitwise_currency: string | null;
          splitwise_group: string | null;
          user_id: string;
        };
        Insert: {
          amount?: number | null;
          amount_eur?: number | null;
          bill_account?: string | null;
          bill_ref?: string | null;
          created_at?: string;
          id?: string;
          kind: string;
          payback_account?: string | null;
          payback_amount?: number | null;
          payback_currency?: string | null;
          payback_ref?: string | null;
          person_key?: string | null;
          splitwise_currency?: string | null;
          splitwise_group?: string | null;
          user_id: string;
        };
        Update: {
          amount?: number | null;
          amount_eur?: number | null;
          bill_account?: string | null;
          bill_ref?: string | null;
          created_at?: string;
          id?: string;
          kind?: string;
          payback_account?: string | null;
          payback_amount?: number | null;
          payback_currency?: string | null;
          payback_ref?: string | null;
          person_key?: string | null;
          splitwise_currency?: string | null;
          splitwise_group?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "payback_uses_bill_account_bill_ref_fkey";
            columns: ["bill_account", "bill_ref"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["account_uid", "entry_reference"];
          },
        ];
      };
      splitwise_balances: {
        Row: {
          balance: number;
          basis: string;
          currency: string;
          group_name: string;
          is_me: boolean;
          person: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          balance: number;
          basis?: string;
          currency: string;
          group_name: string;
          is_me?: boolean;
          person: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          balance?: number;
          basis?: string;
          currency?: string;
          group_name?: string;
          is_me?: boolean;
          person?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      splitwise_expenses: {
        Row: {
          amount: number;
          batch_id: string;
          booking_date: string;
          category: string | null;
          created_at: string;
          currency: string;
          description: string;
          fingerprint: string;
          group_name: string;
          id: string;
          linked_account_uid: string | null;
          linked_entry_reference: string | null;
          source: string;
          splitwise_id: number | null;
          splitwise_updated_at: string | null;
          user_id: string;
        };
        Insert: {
          amount: number;
          batch_id: string;
          booking_date: string;
          category?: string | null;
          created_at?: string;
          currency: string;
          description: string;
          fingerprint: string;
          group_name: string;
          id?: string;
          linked_account_uid?: string | null;
          linked_entry_reference?: string | null;
          source?: string;
          splitwise_id?: number | null;
          splitwise_updated_at?: string | null;
          user_id: string;
        };
        Update: {
          amount?: number;
          batch_id?: string;
          booking_date?: string;
          category?: string | null;
          created_at?: string;
          currency?: string;
          description?: string;
          fingerprint?: string;
          group_name?: string;
          id?: string;
          linked_account_uid?: string | null;
          linked_entry_reference?: string | null;
          source?: string;
          splitwise_id?: number | null;
          splitwise_updated_at?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      splitwise_review: {
        Row: {
          booking_date: string;
          cost: number;
          counterparty: string | null;
          created_at: string;
          currency: string;
          description: string;
          group_name: string;
          id: string;
          kind: string;
          linked_account_uid: string | null;
          linked_entry_reference: string | null;
          my_paid: number;
          my_share: number;
          rejected_entry_references: string[];
          splitwise_id: number;
          splitwise_updated_at: string | null;
          status: string;
          user_id: string;
        };
        Insert: {
          booking_date: string;
          cost: number;
          counterparty: string | null;
          created_at?: string;
          currency: string;
          description: string;
          group_name: string;
          id?: string;
          kind: string;
          linked_account_uid?: string | null;
          linked_entry_reference?: string | null;
          my_paid: number;
          my_share: number;
          rejected_entry_references?: string[];
          splitwise_id: number;
          splitwise_updated_at?: string | null;
          status?: string;
          user_id: string;
        };
        Update: {
          booking_date?: string;
          cost?: number;
          counterparty?: string | null;
          created_at?: string;
          currency?: string;
          description?: string;
          group_name?: string;
          id?: string;
          kind?: string;
          linked_account_uid?: string | null;
          linked_entry_reference?: string | null;
          my_paid?: number;
          my_share?: number;
          rejected_entry_references?: string[];
          splitwise_id?: number;
          splitwise_updated_at?: string | null;
          status?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      category_budgets: {
        Row: {
          user_id: string;
          category: string;
          month: string;
          amount: number;
          rollover: boolean;
          updated_at: string;
        };
        Insert: {
          user_id?: string;
          category: string;
          month: string;
          amount: number;
          rollover?: boolean;
          updated_at?: string;
        };
        Update: {
          user_id?: string;
          category?: string;
          month?: string;
          amount?: number;
          rollover?: boolean;
          updated_at?: string;
        };
        Relationships: [];
      };
      user_categories: {
        Row: {
          user_id: string;
          name: string;
          hidden: boolean;
          icon: string | null;
          color: string | null;
          created_at: string;
        };
        Insert: {
          user_id?: string;
          name: string;
          hidden?: boolean;
          icon?: string | null;
          color?: string | null;
          created_at?: string;
        };
        Update: {
          user_id?: string;
          name?: string;
          hidden?: boolean;
          icon?: string | null;
          color?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      recurring_streams: {
        Row: {
          account_uid: string | null;
          cadence: string | null;
          cancelled_on: string | null;
          category: string | null;
          charge_count: number | null;
          currency: string;
          custom_interval_unit: string | null;
          custom_interval_value: number | null;
          detected_at: string | null;
          detected_status: string | null;
          display_name: string | null;
          first_charged: string | null;
          id: string;
          is_direct_debit: boolean | null;
          last_charged: string | null;
          merchant_key: string;
          next_expected: string | null;
          source: string;
          stream_key: string;
          typical_amount: number | null;
          typical_amount_eur: number | null;
          updated_at: string | null;
          user_cadence: string | null;
          user_id: string;
          prev_user_status: string | null;
          user_status: string | null;
        };
        Insert: {
          account_uid?: string | null;
          cadence?: string | null;
          cancelled_on?: string | null;
          category?: string | null;
          charge_count?: number | null;
          currency: string;
          custom_interval_unit?: string | null;
          custom_interval_value?: number | null;
          detected_at?: string | null;
          detected_status?: string | null;
          display_name?: string | null;
          first_charged?: string | null;
          id?: string;
          is_direct_debit?: boolean | null;
          last_charged?: string | null;
          merchant_key: string;
          next_expected?: string | null;
          source?: string;
          stream_key: string;
          typical_amount?: number | null;
          typical_amount_eur?: number | null;
          updated_at?: string | null;
          user_cadence?: string | null;
          user_id: string;
          prev_user_status?: string | null;
          user_status?: string | null;
        };
        Update: {
          account_uid?: string | null;
          cadence?: string | null;
          cancelled_on?: string | null;
          category?: string | null;
          charge_count?: number | null;
          currency?: string;
          custom_interval_unit?: string | null;
          custom_interval_value?: number | null;
          detected_at?: string | null;
          detected_status?: string | null;
          display_name?: string | null;
          first_charged?: string | null;
          id?: string;
          is_direct_debit?: boolean | null;
          last_charged?: string | null;
          merchant_key?: string;
          next_expected?: string | null;
          source?: string;
          stream_key?: string;
          typical_amount?: number | null;
          typical_amount_eur?: number | null;
          updated_at?: string | null;
          user_cadence?: string | null;
          user_id?: string;
          prev_user_status?: string | null;
          user_status?: string | null;
        };
        Relationships: [];
      };
      subscription_billing_overrides: {
        Row: {
          billing_frequency: string | null;
          created_at: string;
          creditor_name: string;
          custom_interval_unit: string | null;
          custom_interval_value: number | null;
          dismissed: boolean;
          user_id: string;
        };
        Insert: {
          billing_frequency?: string | null;
          created_at?: string;
          creditor_name: string;
          custom_interval_unit?: string | null;
          custom_interval_value?: number | null;
          dismissed?: boolean;
          user_id: string;
        };
        Update: {
          billing_frequency?: string | null;
          created_at?: string;
          creditor_name?: string;
          custom_interval_unit?: string | null;
          custom_interval_value?: number | null;
          dismissed?: boolean;
          user_id?: string;
        };
        Relationships: [];
      };
      transactions: {
        Row: {
          account_uid: string;
          amount: number;
          bank_transaction_code: string | null;
          booking_date: string | null;
          category: string | null;
          category_source: string | null;
          broker_ref: string | null;
          broker_label: string | null;
          created_at: string | null;
          credit_answer: string | null;
          credit_debit_indicator: string | null;
          creditor_name: string | null;
          merchant_key: string | null;
          custom_name: string | null;
          currency: string;
          debtor_name: string | null;
          entry_reference: string;
          import_batch_id: string | null;
          deleted_at: string | null;
          refund_of: string | null;
          note: string | null;
          tags: string[];
          flow_type: string | null;
          flow_source: string | null;
          own_counterparty: boolean | null;
          owed_by: string | null;
          pending: boolean;
          owed_settled: boolean;
          personal_amount: number | null;
          raw: Json | null;
          remittance_info: string | null;
          payback_contact: string | null;
          dismissed_link_contact: string | null;
          payback_prior_flow: string | null;
          payback_prior_source: string | null;
          settled_at: string | null;
          settled_by_account: string | null;
          settled_by_ref: string | null;
          transaction_type: string | null;
          transaction_type_source: string | null;
          user_id: string;
          value_date: string | null;
          worth_it: string | null;
          worth_it_prompted_at: string | null;
        };
        Insert: {
          account_uid?: string | null;
          amount: number;
          bank_transaction_code?: string | null;
          booking_date?: string | null;
          category?: string | null;
          category_source?: string | null;
          broker_ref?: string | null;
          broker_label?: string | null;
          created_at?: string | null;
          credit_answer?: string | null;
          credit_debit_indicator?: string | null;
          creditor_name?: string | null;
          merchant_key?: string | null;
          custom_name?: string | null;
          currency: string;
          debtor_name?: string | null;
          entry_reference: string;
          import_batch_id?: string | null;
          deleted_at?: string | null;
          refund_of?: string | null;
          note?: string | null;
          tags?: string[];
          flow_type?: string | null;
          flow_source?: string | null;
          own_counterparty?: boolean | null;
          owed_by?: string | null;
          pending?: boolean;
          owed_settled?: boolean;
          personal_amount?: number | null;
          raw?: Json | null;
          remittance_info?: string | null;
          payback_contact?: string | null;
          dismissed_link_contact?: string | null;
          payback_prior_flow?: string | null;
          payback_prior_source?: string | null;
          settled_at?: string | null;
          settled_by_account?: string | null;
          settled_by_ref?: string | null;
          transaction_type?: string | null;
          transaction_type_source?: string | null;
          user_id: string;
          value_date?: string | null;
          worth_it?: string | null;
          worth_it_prompted_at?: string | null;
        };
        Update: {
          account_uid?: string | null;
          amount?: number;
          bank_transaction_code?: string | null;
          booking_date?: string | null;
          category?: string | null;
          category_source?: string | null;
          broker_ref?: string | null;
          broker_label?: string | null;
          created_at?: string | null;
          credit_answer?: string | null;
          credit_debit_indicator?: string | null;
          creditor_name?: string | null;
          merchant_key?: string | null;
          custom_name?: string | null;
          currency?: string;
          debtor_name?: string | null;
          entry_reference?: string;
          import_batch_id?: string | null;
          deleted_at?: string | null;
          refund_of?: string | null;
          note?: string | null;
          tags?: string[];
          flow_type?: string | null;
          flow_source?: string | null;
          own_counterparty?: boolean | null;
          owed_by?: string | null;
          pending?: boolean;
          owed_settled?: boolean;
          personal_amount?: number | null;
          raw?: Json | null;
          remittance_info?: string | null;
          payback_contact?: string | null;
          dismissed_link_contact?: string | null;
          payback_prior_flow?: string | null;
          payback_prior_source?: string | null;
          settled_at?: string | null;
          settled_by_account?: string | null;
          settled_by_ref?: string | null;
          transaction_type?: string | null;
          transaction_type_source?: string | null;
          user_id?: string;
          value_date?: string | null;
          worth_it?: string | null;
          worth_it_prompted_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "transactions_account_uid_fkey";
            columns: ["account_uid"];
            isOneToOne: false;
            referencedRelation: "accounts";
            referencedColumns: ["uid"];
          },
          {
            foreignKeyName: "transactions_account_uid_fkey";
            columns: ["account_uid"];
            isOneToOne: false;
            referencedRelation: "v_bank_accounts_latest";
            referencedColumns: ["uid"];
          },
        ];
      };
      transfer_pairs: {
        Row: {
          created_at: string;
          id: string;
          in_account_uid: string;
          in_ref: string;
          out_account_uid: string;
          out_ref: string;
          status: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          in_account_uid: string;
          in_ref: string;
          out_account_uid: string;
          out_ref: string;
          status?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          in_account_uid?: string;
          in_ref?: string;
          out_account_uid?: string;
          out_ref?: string;
          status?: string;
          user_id?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      person_shares: {
        Row: {
          account_uid: string | null;
          booking_date: string | null;
          currency: string | null;
          entry_reference: string | null;
          open: number | null;
          open_eur: number | null;
          owed: number | null;
          owed_eur: number | null;
          paid: number | null;
          paid_eur: number | null;
          person: string | null;
          person_key: string | null;
          position: number | null;
          user_id: string | null;
        };
        Relationships: [];
      };
      v_bank_accounts_latest: {
        Row: {
          amount: number | null;
          amount_eur: number | null;
          bank_country: string | null;
          bank_logo: string | null;
          bank_name: string | null;
          consent_valid_until: string | null;
          currency: string | null;
          iban: string | null;
          label: string | null;
          snapshot_date: string | null;
          uid: string | null;
          user_id: string | null;
          account_type: string | null;
          manual: boolean | null;
          sync_error: string | null;
          sync_error_at: string | null;
        };
        Relationships: [];
      };
      v_crypto_latest: {
        Row: {
          amount: number | null;
          asset_symbol: string | null;
          name: string | null;
          price_usd: number | null;
          snapshot_date: string | null;
          source: string | null;
          user_id: string | null;
          value_eur: number | null;
          value_usd: number | null;
        };
        Relationships: [];
      };
      v_income_vs_expenses_monthly: {
        Row: {
          expenses_eur: number | null;
          income_eur: number | null;
          month: string | null;
          user_id: string | null;
        };
        Relationships: [];
      };
      v_net_worth_daily: {
        Row: {
          bank_total_eur: number | null;
          crypto_total_eur: number | null;
          portfolio_bonds_eur: number | null;
          portfolio_total_eur: number | null;
          snapshot_date: string | null;
          total_eur: number | null;
          user_id: string | null;
          liabilities_eur: number | null;
        };
        Relationships: [];
      };
      v_net_worth_eur: {
        Row: {
          account_uid: string | null;
          amount: number | null;
          amount_eur: number | null;
          currency: string | null;
          snapshot_date: string | null;
          user_id: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "net_worth_snapshots_account_uid_fkey";
            columns: ["account_uid"];
            isOneToOne: false;
            referencedRelation: "accounts";
            referencedColumns: ["uid"];
          },
          {
            foreignKeyName: "net_worth_snapshots_account_uid_fkey";
            columns: ["account_uid"];
            isOneToOne: false;
            referencedRelation: "v_bank_accounts_latest";
            referencedColumns: ["uid"];
          },
        ];
      };
      v_portfolio_latest: {
        Row: {
          asset_type: string | null;
          broker_label: string | null;
          currency: string | null;
          isin: string | null;
          name: string | null;
          price: number | null;
          shares: number | null;
          snapshot_date: string | null;
          user_id: string | null;
          value_eur: number | null;
          value_native: number | null;
        };
        Relationships: [];
      };
      v_spend_by_category_monthly: {
        Row: {
          category: string | null;
          month: string | null;
          spend_eur: number | null;
          user_id: string | null;
        };
        Relationships: [];
      };
      v_splitwise_eur: {
        Row: {
          amount: number | null;
          amount_eur: number | null;
          booking_date: string | null;
          category: string | null;
          currency: string | null;
          description: string | null;
          group_name: string | null;
          id: string | null;
          user_id: string | null;
        };
        Relationships: [];
      };
      v_subscriptions: {
        Row: {
          amount: number | null;
          billing_frequency: string | null;
          billing_frequency_is_manual: boolean | null;
          category: string | null;
          charge_count: number | null;
          creditor_name: string | null;
          currency: string | null;
          custom_interval_unit: string | null;
          custom_interval_value: number | null;
          interval_days: number | null;
          last_charged: string | null;
          monthly_equivalent_eur: number | null;
          signed_amount_eur: number | null;
          user_id: string | null;
        };
        Relationships: [];
      };
      v_transactions_eur: {
        Row: {
          account_uid: string | null;
          amount: number | null;
          bank_creditor_name: string | null;
          booking_date: string | null;
          category: string | null;
          created_at: string | null;
          credit_debit_indicator: string | null;
          creditor_name: string | null;
          currency: string | null;
          entry_reference: string | null;
          flow_type: string | null;
          owed_by: string | null;
          owed_settled: boolean | null;
          payer_name: string | null;
          pending: boolean | null;
          personal_amount: number | null;
          personal_signed_amount_eur: number | null;
          refund_of: string | null;
          note: string | null;
          tags: string[] | null;
          settled_at: string | null;
          signed_amount_eur: number | null;
          transaction_type: string | null;
          user_id: string | null;
          worth_it: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "transactions_account_uid_fkey";
            columns: ["account_uid"];
            isOneToOne: false;
            referencedRelation: "accounts";
            referencedColumns: ["uid"];
          },
          {
            foreignKeyName: "transactions_account_uid_fkey";
            columns: ["account_uid"];
            isOneToOne: false;
            referencedRelation: "v_bank_accounts_latest";
            referencedColumns: ["uid"];
          },
        ];
      };
      v_unexplained_credits: {
        Row: {
          account_uid: string | null;
          after_last_csv: boolean | null;
          amount: number | null;
          amount_eur: number | null;
          booking_date: string | null;
          credit_answer: string | null;
          csv_corrected: boolean | null;
          csv_says: string | null;
          currency: string | null;
          entry_reference: string | null;
          income_kind: string | null;
          last_csv_date: string | null;
          pending: boolean | null;
          question_due: boolean | null;
          state: string | null;
          user_id: string | null;
        };
        Relationships: [];
      };
    };
    Functions: {
      answer_credits: {
        Args: { p_rows: Json; p_answer: string | null };
        Returns: number;
      };
      match_broker_rows: {
        Args: { p_user?: string };
        Returns: { matched: number; cleared: number; unmatched: number };
      };
      net_worth_series: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      my_transaction_tags: {
        Args: Record<PropertyKey, never>;
        Returns: Array<{ tag: string; uses: number }>;
      };
      set_account_type: {
        Args: { p_account: string; p_type: string | null };
        Returns: undefined;
      };
      add_manual_debt: {
        Args: { p_name: string; p_amount: number; p_currency?: string };
        Returns: string;
      };
      set_manual_balance: {
        Args: { p_account: string; p_amount: number };
        Returns: undefined;
      };
      delete_manual_debt: {
        Args: { p_account: string };
        Returns: undefined;
      };
      resolve_transfer_pair: {
        Args: { p_pair: string; p_keep: boolean };
        Returns: undefined;
      };
      add_manual_transaction: {
        Args: {
          p_booking_date: string;
          p_description: string;
          p_amount: number;
          p_direction: string;
          p_currency?: string;
          p_category?: string | null;
          p_source?: string | null;
        };
        Returns: Array<{ account_uid: string; entry_reference: string }>;
      };
      set_holding_quantity: {
        Args: { p_kind: string; p_key: string; p_quantity: number; p_source?: string | null };
        Returns: number;
      };
      delete_holding: {
        Args: { p_kind: string; p_key: string; p_source?: string | null };
        Returns: number;
      };
      holding_performance_days: {
        Args: { p_days: Array<string> };
        Returns: Json;
      };
      holding_performance: {
        Args: { p_from: string; p_last_move?: boolean };
        Returns: Array<{
          kind: string;
          key: string;
          name: string | null;
          quantity: number | null;
          start_date: string | null;
          start_price_eur: number | null;
          end_date: string | null;
          end_price_eur: number | null;
          status: string;
        }>;
      };
      claim_push_subscription: {
        Args: { p_auth: string; p_endpoint: string; p_p256dh: string };
        Returns: undefined;
      };
      register_dashboard_origin: {
        Args: Record<PropertyKey, never>;
        Returns: string;
      };
      apply_splitwise_corrections: {
        Args: {
          p_add: Json;
          p_batch: string;
          p_edit: Json;
          p_group: string;
          p_remove: Json;
        };
        Returns: Json;
      };
      import_splitwise: {
        Args: {
          p_batch: string;
          p_from: string;
          p_group: string;
          p_links: Json;
          p_shares: Json;
          p_to: string;
        };
        Returns: Json;
      };
      apply_payback: {
        Args: {
          p_account: string;
          p_ref: string;
          p_contact: string;
          p_shares: Json;
          p_remember?: boolean;
        };
        Returns: Json;
      };
      preview_payback: {
        Args: { p_account: string; p_ref: string; p_contact: string };
        Returns: Json;
      };
      payback_candidates: {
        Args: { p_days?: number };
        Returns: Array<{
          account_uid: string;
          entry_reference: string;
          booking_date: string;
          amount: number;
          currency: string;
          amount_eur: number | null;
          payer: string | null;
          linked_contact: string | null;
        }>;
      };
      move_category: {
        Args: { p_from: string; p_to: string };
        Returns: number;
      };
      record_payback: {
        Args: { p_account: string; p_ref: string; p_contact: string; p_remember?: boolean };
        Returns: Json;
      };
      save_split: {
        Args: { p_account: string; p_ref: string; p_mine: number; p_shares: Json };
        Returns: undefined;
      };
      settle_share: {
        Args: { p_account: string; p_ref: string; p_person: string; p_amount?: number };
        Returns: undefined;
      };
      settle_splits: {
        Args: { p_rows: Json; p_settled: boolean };
        Returns: undefined;
      };
      unplaced_paybacks: {
        Args: Record<PropertyKey, never>;
        Returns: Array<{
          account_uid: string;
          entry_reference: string;
          booking_date: string;
          contact: string;
          currency: string;
          amount: number;
          not_placed: number;
          on_bills: number;
          to_splitwise: number;
        }>;
      };
      place_payback: {
        Args: {
          p_account: string;
          p_ref: string;
          p_bill_account?: string;
          p_bill_ref?: string;
          p_amount?: number;
          p_splitwise?: boolean;
        };
        Returns: Json;
      };
      dismiss_payback: {
        Args: { p_account: string; p_ref: string };
        Returns: Json;
      };
      undo_payback: {
        Args: { p_account: string; p_ref: string; p_forget?: boolean };
        Returns: Json;
      };
      save_splitwise_balances: {
        Args: { p_balances: Json; p_group: string };
        Returns: Json;
      };
      stream_action: {
        Args: { p_stream: string; p_action: string; p_args?: Json };
        Returns: undefined;
      };
      get_splitwise_connection: {
        Args: Record<PropertyKey, never>;
        Returns: Array<{
          connected: boolean;
          status: string | null;
          display_name: string | null;
          last_synced_at: string | null;
          last_error: string | null;
          synced_data: boolean;
        }>;
      };
      link_splitwise_review: {
        Args: { p_id: string; p_account_uid: string; p_entry_reference: string };
        Returns: Json;
      };
      count_splitwise_review: {
        Args: { p_id: string };
        Returns: Json;
      };
      dismiss_splitwise_review: {
        Args: { p_id: string };
        Returns: Json;
      };
      reject_splitwise_match: {
        Args: { p_id: string; p_entry_reference: string };
        Returns: Json;
      };
      undo_splitwise_import: {
        Args: { p_batch: string };
        Returns: Json;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema["CompositeTypes"] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;
