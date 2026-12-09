/**
 * Supabase database types — GENERATED. Do not edit by hand.
 * Regenerate after applying migrations: `npm run db:types`.
 * Types describe table shapes only; grants and RLS (supabase/migrations)
 * still decide what each role may actually read or write.
 */

export type Json =
  string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  public: {
    Tables: {
      account_import_mappings: {
        Row: {
          account_id: string;
          mapping: NonNullable<Json>;
          updated_at: string;
          workspace_id: string;
        };
        ComputedFields: never;
        Insert: {
          account_id: string;
          mapping: NonNullable<Json>;
          updated_at?: string;
          workspace_id: string;
        };
        Update: {
          account_id?: string;
          mapping?: NonNullable<Json>;
          updated_at?: string;
          workspace_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "account_import_mappings_account_fkey";
            columns: ["workspace_id", "account_id"];
            isOneToOne: false;
            referencedRelation: "account_balances";
            referencedColumns: ["workspace_id", "account_id"];
          },
          {
            foreignKeyName: "account_import_mappings_account_fkey";
            columns: ["workspace_id", "account_id"];
            isOneToOne: false;
            referencedRelation: "accounts";
            referencedColumns: ["workspace_id", "id"];
          },
        ];
      };
      accounts: {
        Row: {
          archived_at: string | null;
          created_at: string;
          created_by: string;
          credit_limit_paise: number | null;
          id: string;
          idempotency_key: string | null;
          institution_label: string | null;
          name: string;
          status: Database["public"]["Enums"]["account_status"];
          type: Database["public"]["Enums"]["account_type"];
          updated_at: string;
          workspace_id: string;
        };
        ComputedFields: never;
        Insert: {
          archived_at?: string | null;
          created_at?: string;
          created_by: string;
          credit_limit_paise?: number | null;
          id?: string;
          idempotency_key?: string | null;
          institution_label?: string | null;
          name: string;
          status?: Database["public"]["Enums"]["account_status"];
          type: Database["public"]["Enums"]["account_type"];
          updated_at?: string;
          workspace_id: string;
        };
        Update: {
          archived_at?: string | null;
          created_at?: string;
          created_by?: string;
          credit_limit_paise?: number | null;
          id?: string;
          idempotency_key?: string | null;
          institution_label?: string | null;
          name?: string;
          status?: Database["public"]["Enums"]["account_status"];
          type?: Database["public"]["Enums"]["account_type"];
          updated_at?: string;
          workspace_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "accounts_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "workspaces";
            referencedColumns: ["id"];
          },
        ];
      };
      audit_logs: {
        Row: {
          action: string;
          actor_id: string | null;
          created_at: string;
          entity_id: string | null;
          entity_type: string;
          id: number;
          metadata: NonNullable<Json>;
          workspace_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          actor_id?: string | null;
          created_at?: string;
          entity_id?: string | null;
          entity_type: string;
          id?: never;
          metadata?: NonNullable<Json>;
          workspace_id?: string | null;
        };
        Update: {
          action?: string;
          actor_id?: string | null;
          created_at?: string;
          entity_id?: string | null;
          entity_type?: string;
          id?: never;
          metadata?: NonNullable<Json>;
          workspace_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "audit_logs_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "workspaces";
            referencedColumns: ["id"];
          },
        ];
      };
      budget_categories: {
        Row: {
          budget_id: string;
          category_id: string;
          limit_paise: number;
          workspace_id: string;
        };
        ComputedFields: never;
        Insert: {
          budget_id: string;
          category_id: string;
          limit_paise: number;
          workspace_id: string;
        };
        Update: {
          budget_id?: string;
          category_id?: string;
          limit_paise?: number;
          workspace_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "budget_categories_budget_fkey";
            columns: ["workspace_id", "budget_id"];
            isOneToOne: false;
            referencedRelation: "budgets";
            referencedColumns: ["workspace_id", "id"];
          },
          {
            foreignKeyName: "budget_categories_category_id_fkey";
            columns: ["category_id"];
            isOneToOne: false;
            referencedRelation: "categories";
            referencedColumns: ["id"];
          },
        ];
      };
      budgets: {
        Row: {
          archived_at: string | null;
          created_at: string;
          created_by: string;
          ends_on: string | null;
          id: string;
          idempotency_key: string;
          name: string;
          overall_limit_paise: number | null;
          period: Database["public"]["Enums"]["budget_period"];
          starts_on: string;
          status: Database["public"]["Enums"]["budget_status"];
          updated_at: string;
          warn_at_percent: number;
          workspace_id: string;
        };
        ComputedFields: never;
        Insert: {
          archived_at?: string | null;
          created_at?: string;
          created_by: string;
          ends_on?: string | null;
          id?: string;
          idempotency_key: string;
          name: string;
          overall_limit_paise?: number | null;
          period: Database["public"]["Enums"]["budget_period"];
          starts_on: string;
          status?: Database["public"]["Enums"]["budget_status"];
          updated_at?: string;
          warn_at_percent?: number;
          workspace_id: string;
        };
        Update: {
          archived_at?: string | null;
          created_at?: string;
          created_by?: string;
          ends_on?: string | null;
          id?: string;
          idempotency_key?: string;
          name?: string;
          overall_limit_paise?: number | null;
          period?: Database["public"]["Enums"]["budget_period"];
          starts_on?: string;
          status?: Database["public"]["Enums"]["budget_status"];
          updated_at?: string;
          warn_at_percent?: number;
          workspace_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "budgets_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "workspaces";
            referencedColumns: ["id"];
          },
        ];
      };
      categories: {
        Row: {
          archived_at: string | null;
          created_at: string;
          created_by: string | null;
          id: string;
          kind: Database["public"]["Enums"]["category_kind"];
          name: string;
          parent_id: string | null;
          slug: string | null;
          status: Database["public"]["Enums"]["account_status"];
          updated_at: string;
          workspace_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          archived_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          kind: Database["public"]["Enums"]["category_kind"];
          name: string;
          parent_id?: string | null;
          slug?: string | null;
          status?: Database["public"]["Enums"]["account_status"];
          updated_at?: string;
          workspace_id?: string | null;
        };
        Update: {
          archived_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          kind?: Database["public"]["Enums"]["category_kind"];
          name?: string;
          parent_id?: string | null;
          slug?: string | null;
          status?: Database["public"]["Enums"]["account_status"];
          updated_at?: string;
          workspace_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "categories_parent_id_fkey";
            columns: ["parent_id"];
            isOneToOne: false;
            referencedRelation: "categories";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "categories_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "workspaces";
            referencedColumns: ["id"];
          },
        ];
      };
      expense_splits: {
        Row: {
          created_at: string;
          created_by: string;
          id: string;
          journal_id: string;
          method: Database["public"]["Enums"]["split_method"];
          payer_id: string;
          status: Database["public"]["Enums"]["split_status"];
          total_paise: number;
          voided_at: string | null;
          workspace_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by: string;
          id?: string;
          journal_id: string;
          method: Database["public"]["Enums"]["split_method"];
          payer_id: string;
          status?: Database["public"]["Enums"]["split_status"];
          total_paise: number;
          voided_at?: string | null;
          workspace_id: string;
        };
        Update: {
          created_at?: string;
          created_by?: string;
          id?: string;
          journal_id?: string;
          method?: Database["public"]["Enums"]["split_method"];
          payer_id?: string;
          status?: Database["public"]["Enums"]["split_status"];
          total_paise?: number;
          voided_at?: string | null;
          workspace_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "expense_splits_journal_fkey";
            columns: ["workspace_id", "journal_id"];
            isOneToOne: false;
            referencedRelation: "journal_entries";
            referencedColumns: ["workspace_id", "id"];
          },
          {
            foreignKeyName: "expense_splits_journal_fkey";
            columns: ["workspace_id", "journal_id"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["workspace_id", "id"];
          },
          {
            foreignKeyName: "expense_splits_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "workspaces";
            referencedColumns: ["id"];
          },
        ];
      };
      import_batches: {
        Row: {
          account_id: string;
          commit_key: string | null;
          committed_at: string | null;
          committed_by: string | null;
          created_at: string;
          created_by: string;
          file_name: string;
          fingerprint: string;
          id: string;
          idempotency_key: string;
          imported_count: number;
          mapping: NonNullable<Json>;
          rejected_count: number;
          reversed_at: string | null;
          row_count: number;
          skipped_count: number;
          status: Database["public"]["Enums"]["import_status"];
          updated_at: string;
          workspace_id: string;
        };
        ComputedFields: never;
        Insert: {
          account_id: string;
          commit_key?: string | null;
          committed_at?: string | null;
          committed_by?: string | null;
          created_at?: string;
          created_by: string;
          file_name: string;
          fingerprint: string;
          id?: string;
          idempotency_key: string;
          imported_count?: number;
          mapping: NonNullable<Json>;
          rejected_count?: number;
          reversed_at?: string | null;
          row_count: number;
          skipped_count?: number;
          status?: Database["public"]["Enums"]["import_status"];
          updated_at?: string;
          workspace_id: string;
        };
        Update: {
          account_id?: string;
          commit_key?: string | null;
          committed_at?: string | null;
          committed_by?: string | null;
          created_at?: string;
          created_by?: string;
          file_name?: string;
          fingerprint?: string;
          id?: string;
          idempotency_key?: string;
          imported_count?: number;
          mapping?: NonNullable<Json>;
          rejected_count?: number;
          reversed_at?: string | null;
          row_count?: number;
          skipped_count?: number;
          status?: Database["public"]["Enums"]["import_status"];
          updated_at?: string;
          workspace_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "import_batches_account_fkey";
            columns: ["workspace_id", "account_id"];
            isOneToOne: false;
            referencedRelation: "account_balances";
            referencedColumns: ["workspace_id", "account_id"];
          },
          {
            foreignKeyName: "import_batches_account_fkey";
            columns: ["workspace_id", "account_id"];
            isOneToOne: false;
            referencedRelation: "accounts";
            referencedColumns: ["workspace_id", "id"];
          },
          {
            foreignKeyName: "import_batches_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "workspaces";
            referencedColumns: ["id"];
          },
        ];
      };
      import_rows: {
        Row: {
          amount_paise: number | null;
          batch_id: string;
          category_id: string | null;
          category_note: string | null;
          counter_account_id: string | null;
          description: string | null;
          duplicate_of: string | null;
          duplicate_of_row: number | null;
          effective_date: string | null;
          errors: string[];
          include: boolean;
          journal_id: string | null;
          kind: Database["public"]["Enums"]["import_row_kind"];
          row_no: number;
          status: Database["public"]["Enums"]["import_row_status"];
          workspace_id: string;
        };
        ComputedFields: never;
        Insert: {
          amount_paise?: number | null;
          batch_id: string;
          category_id?: string | null;
          category_note?: string | null;
          counter_account_id?: string | null;
          description?: string | null;
          duplicate_of?: string | null;
          duplicate_of_row?: number | null;
          effective_date?: string | null;
          errors?: string[];
          include?: boolean;
          journal_id?: string | null;
          kind: Database["public"]["Enums"]["import_row_kind"];
          row_no: number;
          status: Database["public"]["Enums"]["import_row_status"];
          workspace_id: string;
        };
        Update: {
          amount_paise?: number | null;
          batch_id?: string;
          category_id?: string | null;
          category_note?: string | null;
          counter_account_id?: string | null;
          description?: string | null;
          duplicate_of?: string | null;
          duplicate_of_row?: number | null;
          effective_date?: string | null;
          errors?: string[];
          include?: boolean;
          journal_id?: string | null;
          kind?: Database["public"]["Enums"]["import_row_kind"];
          row_no?: number;
          status?: Database["public"]["Enums"]["import_row_status"];
          workspace_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "import_rows_batch_fkey";
            columns: ["workspace_id", "batch_id"];
            isOneToOne: false;
            referencedRelation: "import_batches";
            referencedColumns: ["workspace_id", "id"];
          },
          {
            foreignKeyName: "import_rows_category_id_fkey";
            columns: ["category_id"];
            isOneToOne: false;
            referencedRelation: "categories";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "import_rows_counter_account_fkey";
            columns: ["workspace_id", "counter_account_id"];
            isOneToOne: false;
            referencedRelation: "account_balances";
            referencedColumns: ["workspace_id", "account_id"];
          },
          {
            foreignKeyName: "import_rows_counter_account_fkey";
            columns: ["workspace_id", "counter_account_id"];
            isOneToOne: false;
            referencedRelation: "accounts";
            referencedColumns: ["workspace_id", "id"];
          },
          {
            foreignKeyName: "import_rows_duplicate_of_fkey";
            columns: ["duplicate_of"];
            isOneToOne: false;
            referencedRelation: "journal_entries";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "import_rows_duplicate_of_fkey";
            columns: ["duplicate_of"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "import_rows_journal_id_fkey";
            columns: ["journal_id"];
            isOneToOne: false;
            referencedRelation: "journal_entries";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "import_rows_journal_id_fkey";
            columns: ["journal_id"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["id"];
          },
        ];
      };
      investment_holdings: {
        Row: {
          account_id: string;
          archived_at: string | null;
          asset_class: Database["public"]["Enums"]["investment_asset_class"];
          created_at: string;
          created_by: string;
          id: string;
          idempotency_key: string;
          name: string;
          status: Database["public"]["Enums"]["account_status"];
          updated_at: string;
          workspace_id: string;
        };
        ComputedFields: never;
        Insert: {
          account_id: string;
          archived_at?: string | null;
          asset_class: Database["public"]["Enums"]["investment_asset_class"];
          created_at?: string;
          created_by: string;
          id?: string;
          idempotency_key: string;
          name: string;
          status?: Database["public"]["Enums"]["account_status"];
          updated_at?: string;
          workspace_id: string;
        };
        Update: {
          account_id?: string;
          archived_at?: string | null;
          asset_class?: Database["public"]["Enums"]["investment_asset_class"];
          created_at?: string;
          created_by?: string;
          id?: string;
          idempotency_key?: string;
          name?: string;
          status?: Database["public"]["Enums"]["account_status"];
          updated_at?: string;
          workspace_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "investment_holdings_account_fkey";
            columns: ["workspace_id", "account_id"];
            isOneToOne: false;
            referencedRelation: "account_balances";
            referencedColumns: ["workspace_id", "account_id"];
          },
          {
            foreignKeyName: "investment_holdings_account_fkey";
            columns: ["workspace_id", "account_id"];
            isOneToOne: false;
            referencedRelation: "accounts";
            referencedColumns: ["workspace_id", "id"];
          },
          {
            foreignKeyName: "investment_holdings_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "workspaces";
            referencedColumns: ["id"];
          },
        ];
      };
      investment_transactions: {
        Row: {
          amount_paise: number;
          created_at: string;
          created_by: string;
          effective_date: string;
          fees_paise: number;
          holding_id: string;
          id: string;
          idempotency_key: string | null;
          journal_id: string | null;
          kind: Database["public"]["Enums"]["investment_txn_kind"];
          proceeds_paise: number;
          reason: string | null;
          units_micro: number;
          workspace_id: string;
        };
        ComputedFields: never;
        Insert: {
          amount_paise: number;
          created_at?: string;
          created_by: string;
          effective_date: string;
          fees_paise?: number;
          holding_id: string;
          id?: string;
          idempotency_key?: string | null;
          journal_id?: string | null;
          kind: Database["public"]["Enums"]["investment_txn_kind"];
          proceeds_paise?: number;
          reason?: string | null;
          units_micro: number;
          workspace_id: string;
        };
        Update: {
          amount_paise?: number;
          created_at?: string;
          created_by?: string;
          effective_date?: string;
          fees_paise?: number;
          holding_id?: string;
          id?: string;
          idempotency_key?: string | null;
          journal_id?: string | null;
          kind?: Database["public"]["Enums"]["investment_txn_kind"];
          proceeds_paise?: number;
          reason?: string | null;
          units_micro?: number;
          workspace_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "investment_transactions_holding_fkey";
            columns: ["workspace_id", "holding_id"];
            isOneToOne: false;
            referencedRelation: "investment_holdings";
            referencedColumns: ["workspace_id", "id"];
          },
          {
            foreignKeyName: "investment_transactions_journal_id_fkey";
            columns: ["journal_id"];
            isOneToOne: false;
            referencedRelation: "journal_entries";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "investment_transactions_journal_id_fkey";
            columns: ["journal_id"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["id"];
          },
        ];
      };
      investment_valuations: {
        Row: {
          created_at: string;
          created_by: string;
          holding_id: string;
          id: string;
          idempotency_key: string;
          value_paise: number;
          valued_on: string;
          workspace_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by: string;
          holding_id: string;
          id?: string;
          idempotency_key: string;
          value_paise: number;
          valued_on: string;
          workspace_id: string;
        };
        Update: {
          created_at?: string;
          created_by?: string;
          holding_id?: string;
          id?: string;
          idempotency_key?: string;
          value_paise?: number;
          valued_on?: string;
          workspace_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "investment_valuations_holding_fkey";
            columns: ["workspace_id", "holding_id"];
            isOneToOne: false;
            referencedRelation: "investment_holdings";
            referencedColumns: ["workspace_id", "id"];
          },
        ];
      };
      invitations: {
        Row: {
          accepted_at: string | null;
          accepted_by: string | null;
          created_at: string;
          created_by: string;
          declined_at: string | null;
          email: string | null;
          expires_at: string;
          id: string;
          revoked_at: string | null;
          revoked_by: string | null;
          role: Database["public"]["Enums"]["workspace_role"];
          token_hash: string;
          workspace_id: string;
        };
        ComputedFields: never;
        Insert: {
          accepted_at?: string | null;
          accepted_by?: string | null;
          created_at?: string;
          created_by: string;
          declined_at?: string | null;
          email?: string | null;
          expires_at: string;
          id?: string;
          revoked_at?: string | null;
          revoked_by?: string | null;
          role: Database["public"]["Enums"]["workspace_role"];
          token_hash: string;
          workspace_id: string;
        };
        Update: {
          accepted_at?: string | null;
          accepted_by?: string | null;
          created_at?: string;
          created_by?: string;
          declined_at?: string | null;
          email?: string | null;
          expires_at?: string;
          id?: string;
          revoked_at?: string | null;
          revoked_by?: string | null;
          role?: Database["public"]["Enums"]["workspace_role"];
          token_hash?: string;
          workspace_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "invitations_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "workspaces";
            referencedColumns: ["id"];
          },
        ];
      };
      journal_entries: {
        Row: {
          created_at: string;
          created_by: string;
          description: string | null;
          effective_date: string;
          event_type: Database["public"]["Enums"]["journal_event_type"];
          id: string;
          idempotency_key: string;
          linked_journal_id: string | null;
          linked_settlement_id: string | null;
          payment_instrument_id: string | null;
          reason: string | null;
          refund_of: string | null;
          reversal_of: string | null;
          reversed_by: string | null;
          status: Database["public"]["Enums"]["journal_status"];
          workspace_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by: string;
          description?: string | null;
          effective_date: string;
          event_type: Database["public"]["Enums"]["journal_event_type"];
          id?: string;
          idempotency_key: string;
          linked_journal_id?: string | null;
          linked_settlement_id?: string | null;
          payment_instrument_id?: string | null;
          reason?: string | null;
          refund_of?: string | null;
          reversal_of?: string | null;
          reversed_by?: string | null;
          status?: Database["public"]["Enums"]["journal_status"];
          workspace_id: string;
        };
        Update: {
          created_at?: string;
          created_by?: string;
          description?: string | null;
          effective_date?: string;
          event_type?: Database["public"]["Enums"]["journal_event_type"];
          id?: string;
          idempotency_key?: string;
          linked_journal_id?: string | null;
          linked_settlement_id?: string | null;
          payment_instrument_id?: string | null;
          reason?: string | null;
          refund_of?: string | null;
          reversal_of?: string | null;
          reversed_by?: string | null;
          status?: Database["public"]["Enums"]["journal_status"];
          workspace_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "journal_entries_instrument_fkey";
            columns: ["workspace_id", "payment_instrument_id"];
            isOneToOne: false;
            referencedRelation: "payment_instruments";
            referencedColumns: ["workspace_id", "id"];
          },
          {
            foreignKeyName: "journal_entries_linked_journal_id_fkey";
            columns: ["linked_journal_id"];
            isOneToOne: false;
            referencedRelation: "journal_entries";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "journal_entries_linked_journal_id_fkey";
            columns: ["linked_journal_id"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "journal_entries_linked_settlement_id_fkey";
            columns: ["linked_settlement_id"];
            isOneToOne: false;
            referencedRelation: "settlements";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "journal_entries_refund_of_fkey";
            columns: ["workspace_id", "refund_of"];
            isOneToOne: false;
            referencedRelation: "journal_entries";
            referencedColumns: ["workspace_id", "id"];
          },
          {
            foreignKeyName: "journal_entries_refund_of_fkey";
            columns: ["workspace_id", "refund_of"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["workspace_id", "id"];
          },
          {
            foreignKeyName: "journal_entries_reversal_of_fkey";
            columns: ["workspace_id", "reversal_of"];
            isOneToOne: false;
            referencedRelation: "journal_entries";
            referencedColumns: ["workspace_id", "id"];
          },
          {
            foreignKeyName: "journal_entries_reversal_of_fkey";
            columns: ["workspace_id", "reversal_of"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["workspace_id", "id"];
          },
          {
            foreignKeyName: "journal_entries_reversed_by_fkey";
            columns: ["workspace_id", "reversed_by"];
            isOneToOne: false;
            referencedRelation: "journal_entries";
            referencedColumns: ["workspace_id", "id"];
          },
          {
            foreignKeyName: "journal_entries_reversed_by_fkey";
            columns: ["workspace_id", "reversed_by"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["workspace_id", "id"];
          },
          {
            foreignKeyName: "journal_entries_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "workspaces";
            referencedColumns: ["id"];
          },
        ];
      };
      ledger_entries: {
        Row: {
          account_id: string | null;
          amount_paise: number;
          category_id: string | null;
          id: number;
          journal_id: string;
          line_no: number;
          member_id: string | null;
          nominal: Database["public"]["Enums"]["ledger_nominal"] | null;
          side: Database["public"]["Enums"]["ledger_side"];
          workspace_id: string;
        };
        ComputedFields: never;
        Insert: {
          account_id?: string | null;
          amount_paise: number;
          category_id?: string | null;
          id?: never;
          journal_id: string;
          line_no: number;
          member_id?: string | null;
          nominal?: Database["public"]["Enums"]["ledger_nominal"] | null;
          side: Database["public"]["Enums"]["ledger_side"];
          workspace_id: string;
        };
        Update: {
          account_id?: string | null;
          amount_paise?: number;
          category_id?: string | null;
          id?: never;
          journal_id?: string;
          line_no?: number;
          member_id?: string | null;
          nominal?: Database["public"]["Enums"]["ledger_nominal"] | null;
          side?: Database["public"]["Enums"]["ledger_side"];
          workspace_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ledger_entries_account_fkey";
            columns: ["workspace_id", "account_id"];
            isOneToOne: false;
            referencedRelation: "account_balances";
            referencedColumns: ["workspace_id", "account_id"];
          },
          {
            foreignKeyName: "ledger_entries_account_fkey";
            columns: ["workspace_id", "account_id"];
            isOneToOne: false;
            referencedRelation: "accounts";
            referencedColumns: ["workspace_id", "id"];
          },
          {
            foreignKeyName: "ledger_entries_category_id_fkey";
            columns: ["category_id"];
            isOneToOne: false;
            referencedRelation: "categories";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ledger_entries_journal_fkey";
            columns: ["workspace_id", "journal_id"];
            isOneToOne: false;
            referencedRelation: "journal_entries";
            referencedColumns: ["workspace_id", "id"];
          },
          {
            foreignKeyName: "ledger_entries_journal_fkey";
            columns: ["workspace_id", "journal_id"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["workspace_id", "id"];
          },
        ];
      };
      payment_instruments: {
        Row: {
          archived_at: string | null;
          created_at: string;
          created_by: string;
          id: string;
          label: string;
          last4: string | null;
          linked_account_id: string;
          status: Database["public"]["Enums"]["account_status"];
          type: Database["public"]["Enums"]["instrument_type"];
          updated_at: string;
          workspace_id: string;
        };
        ComputedFields: never;
        Insert: {
          archived_at?: string | null;
          created_at?: string;
          created_by: string;
          id?: string;
          label: string;
          last4?: string | null;
          linked_account_id: string;
          status?: Database["public"]["Enums"]["account_status"];
          type: Database["public"]["Enums"]["instrument_type"];
          updated_at?: string;
          workspace_id: string;
        };
        Update: {
          archived_at?: string | null;
          created_at?: string;
          created_by?: string;
          id?: string;
          label?: string;
          last4?: string | null;
          linked_account_id?: string;
          status?: Database["public"]["Enums"]["account_status"];
          type?: Database["public"]["Enums"]["instrument_type"];
          updated_at?: string;
          workspace_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "payment_instruments_linked_account_fkey";
            columns: ["workspace_id", "linked_account_id"];
            isOneToOne: false;
            referencedRelation: "account_balances";
            referencedColumns: ["workspace_id", "account_id"];
          },
          {
            foreignKeyName: "payment_instruments_linked_account_fkey";
            columns: ["workspace_id", "linked_account_id"];
            isOneToOne: false;
            referencedRelation: "accounts";
            referencedColumns: ["workspace_id", "id"];
          },
          {
            foreignKeyName: "payment_instruments_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "workspaces";
            referencedColumns: ["id"];
          },
        ];
      };
      profiles: {
        Row: {
          avatar_path: string | null;
          created_at: string;
          display_name: string | null;
          id: string;
          preferences: NonNullable<Json>;
          timezone: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          avatar_path?: string | null;
          created_at?: string;
          display_name?: string | null;
          id: string;
          preferences?: NonNullable<Json>;
          timezone?: string;
          updated_at?: string;
        };
        Update: {
          avatar_path?: string | null;
          created_at?: string;
          display_name?: string | null;
          id?: string;
          preferences?: NonNullable<Json>;
          timezone?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      savings_contributions: {
        Row: {
          amount_paise: number;
          created_at: string;
          goal_id: string;
          id: string;
          journal_id: string;
          kind: Database["public"]["Enums"]["goal_movement"];
          member_id: string;
          workspace_id: string;
        };
        ComputedFields: never;
        Insert: {
          amount_paise: number;
          created_at?: string;
          goal_id: string;
          id?: string;
          journal_id: string;
          kind: Database["public"]["Enums"]["goal_movement"];
          member_id: string;
          workspace_id: string;
        };
        Update: {
          amount_paise?: number;
          created_at?: string;
          goal_id?: string;
          id?: string;
          journal_id?: string;
          kind?: Database["public"]["Enums"]["goal_movement"];
          member_id?: string;
          workspace_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "savings_contributions_goal_fkey";
            columns: ["workspace_id", "goal_id"];
            isOneToOne: false;
            referencedRelation: "savings_goals";
            referencedColumns: ["workspace_id", "id"];
          },
          {
            foreignKeyName: "savings_contributions_journal_fkey";
            columns: ["workspace_id", "journal_id"];
            isOneToOne: false;
            referencedRelation: "journal_entries";
            referencedColumns: ["workspace_id", "id"];
          },
          {
            foreignKeyName: "savings_contributions_journal_fkey";
            columns: ["workspace_id", "journal_id"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["workspace_id", "id"];
          },
        ];
      };
      savings_goals: {
        Row: {
          account_id: string;
          archived_at: string | null;
          completed_at: string | null;
          created_at: string;
          created_by: string;
          id: string;
          idempotency_key: string;
          name: string;
          status: Database["public"]["Enums"]["goal_status"];
          target_date: string | null;
          target_paise: number;
          updated_at: string;
          workspace_id: string;
        };
        ComputedFields: never;
        Insert: {
          account_id: string;
          archived_at?: string | null;
          completed_at?: string | null;
          created_at?: string;
          created_by: string;
          id?: string;
          idempotency_key: string;
          name: string;
          status?: Database["public"]["Enums"]["goal_status"];
          target_date?: string | null;
          target_paise: number;
          updated_at?: string;
          workspace_id: string;
        };
        Update: {
          account_id?: string;
          archived_at?: string | null;
          completed_at?: string | null;
          created_at?: string;
          created_by?: string;
          id?: string;
          idempotency_key?: string;
          name?: string;
          status?: Database["public"]["Enums"]["goal_status"];
          target_date?: string | null;
          target_paise?: number;
          updated_at?: string;
          workspace_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "savings_goals_account_fkey";
            columns: ["workspace_id", "account_id"];
            isOneToOne: false;
            referencedRelation: "account_balances";
            referencedColumns: ["workspace_id", "account_id"];
          },
          {
            foreignKeyName: "savings_goals_account_fkey";
            columns: ["workspace_id", "account_id"];
            isOneToOne: false;
            referencedRelation: "accounts";
            referencedColumns: ["workspace_id", "id"];
          },
          {
            foreignKeyName: "savings_goals_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "workspaces";
            referencedColumns: ["id"];
          },
        ];
      };
      settlements: {
        Row: {
          amount_paise: number;
          created_at: string;
          created_by: string;
          effective_date: string;
          from_id: string;
          id: string;
          idempotency_key: string;
          note: string | null;
          reason: string | null;
          reversed_at: string | null;
          reversed_by: string | null;
          status: Database["public"]["Enums"]["settlement_status"];
          to_id: string;
          workspace_id: string;
        };
        ComputedFields: never;
        Insert: {
          amount_paise: number;
          created_at?: string;
          created_by: string;
          effective_date: string;
          from_id: string;
          id?: string;
          idempotency_key: string;
          note?: string | null;
          reason?: string | null;
          reversed_at?: string | null;
          reversed_by?: string | null;
          status?: Database["public"]["Enums"]["settlement_status"];
          to_id: string;
          workspace_id: string;
        };
        Update: {
          amount_paise?: number;
          created_at?: string;
          created_by?: string;
          effective_date?: string;
          from_id?: string;
          id?: string;
          idempotency_key?: string;
          note?: string | null;
          reason?: string | null;
          reversed_at?: string | null;
          reversed_by?: string | null;
          status?: Database["public"]["Enums"]["settlement_status"];
          to_id?: string;
          workspace_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "settlements_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "workspaces";
            referencedColumns: ["id"];
          },
        ];
      };
      split_participants: {
        Row: {
          input_value: number | null;
          member_id: string;
          position: number;
          share_paise: number;
          split_id: string;
          workspace_id: string;
        };
        ComputedFields: never;
        Insert: {
          input_value?: number | null;
          member_id: string;
          position: number;
          share_paise: number;
          split_id: string;
          workspace_id: string;
        };
        Update: {
          input_value?: number | null;
          member_id?: string;
          position?: number;
          share_paise?: number;
          split_id?: string;
          workspace_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "split_participants_split_fkey";
            columns: ["workspace_id", "split_id"];
            isOneToOne: false;
            referencedRelation: "expense_splits";
            referencedColumns: ["workspace_id", "id"];
          },
        ];
      };
      workspace_members: {
        Row: {
          created_at: string;
          id: string;
          joined_at: string;
          removed_at: string | null;
          role: Database["public"]["Enums"]["workspace_role"];
          status: Database["public"]["Enums"]["membership_status"];
          updated_at: string;
          user_id: string;
          workspace_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          joined_at?: string;
          removed_at?: string | null;
          role: Database["public"]["Enums"]["workspace_role"];
          status?: Database["public"]["Enums"]["membership_status"];
          updated_at?: string;
          user_id: string;
          workspace_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          joined_at?: string;
          removed_at?: string | null;
          role?: Database["public"]["Enums"]["workspace_role"];
          status?: Database["public"]["Enums"]["membership_status"];
          updated_at?: string;
          user_id?: string;
          workspace_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "workspace_members_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "workspaces";
            referencedColumns: ["id"];
          },
        ];
      };
      workspaces: {
        Row: {
          closed_at: string | null;
          created_at: string;
          currency: string;
          id: string;
          idempotency_key: string | null;
          name: string;
          owner_id: string;
          status: Database["public"]["Enums"]["workspace_status"];
          type: Database["public"]["Enums"]["workspace_type"];
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          closed_at?: string | null;
          created_at?: string;
          currency?: string;
          id?: string;
          idempotency_key?: string | null;
          name: string;
          owner_id: string;
          status?: Database["public"]["Enums"]["workspace_status"];
          type: Database["public"]["Enums"]["workspace_type"];
          updated_at?: string;
        };
        Update: {
          closed_at?: string | null;
          created_at?: string;
          currency?: string;
          id?: string;
          idempotency_key?: string | null;
          name?: string;
          owner_id?: string;
          status?: Database["public"]["Enums"]["workspace_status"];
          type?: Database["public"]["Enums"]["workspace_type"];
          updated_at?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      account_balances: {
        Row: {
          account_id: string;
          balance_paise: string | null;
          created_at: string;
          credit_limit_paise: string | null;
          institution_label: string | null;
          name: string;
          status: Database["public"]["Enums"]["account_status"];
          type: Database["public"]["Enums"]["account_type"];
          workspace_id: string;
        };
        ComputedFields: never;
        Relationships: [
          {
            foreignKeyName: "accounts_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "workspaces";
            referencedColumns: ["id"];
          },
        ];
      };
      transactions: {
        Row: {
          account_ids: string[] | null;
          amount_paise: string | null;
          category_id: string | null;
          created_at: string;
          created_by: string;
          description: string | null;
          effective_date: string;
          event_type: Database["public"]["Enums"]["journal_event_type"];
          id: string;
          payment_instrument_id: string | null;
          reason: string | null;
          refund_of: string | null;
          reversal_of: string | null;
          reversed_by: string | null;
          status: Database["public"]["Enums"]["journal_status"];
          workspace_id: string;
        };
        ComputedFields: never;
        Relationships: [
          {
            foreignKeyName: "journal_entries_instrument_fkey";
            columns: ["workspace_id", "payment_instrument_id"];
            isOneToOne: false;
            referencedRelation: "payment_instruments";
            referencedColumns: ["workspace_id", "id"];
          },
          {
            foreignKeyName: "journal_entries_refund_of_fkey";
            columns: ["workspace_id", "refund_of"];
            isOneToOne: false;
            referencedRelation: "journal_entries";
            referencedColumns: ["workspace_id", "id"];
          },
          {
            foreignKeyName: "journal_entries_refund_of_fkey";
            columns: ["workspace_id", "refund_of"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["workspace_id", "id"];
          },
          {
            foreignKeyName: "journal_entries_reversal_of_fkey";
            columns: ["workspace_id", "reversal_of"];
            isOneToOne: false;
            referencedRelation: "journal_entries";
            referencedColumns: ["workspace_id", "id"];
          },
          {
            foreignKeyName: "journal_entries_reversal_of_fkey";
            columns: ["workspace_id", "reversal_of"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["workspace_id", "id"];
          },
          {
            foreignKeyName: "journal_entries_reversed_by_fkey";
            columns: ["workspace_id", "reversed_by"];
            isOneToOne: false;
            referencedRelation: "journal_entries";
            referencedColumns: ["workspace_id", "id"];
          },
          {
            foreignKeyName: "journal_entries_reversed_by_fkey";
            columns: ["workspace_id", "reversed_by"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["workspace_id", "id"];
          },
          {
            foreignKeyName: "journal_entries_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "workspaces";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Functions: {
      accept_invitation: { Args: { p_token: string }; Returns: string };
      add_valuation: {
        Args: {
          p_holding_id: string;
          p_idempotency_key: string;
          p_value_paise: number;
          p_valued_on: string;
          p_workspace_id: string;
        };
        Returns: string;
      };
      adjust_holding: {
        Args: {
          p_effective_date: string;
          p_holding_id: string;
          p_idempotency_key: string;
          p_reason: string;
          p_units_change_micro: number;
          p_workspace_id: string;
        };
        Returns: string;
      };
      analytics_by_account: {
        Args: { p_from: string; p_to: string; p_workspace_id: string };
        Returns: {
          account_id: string;
          expense_paise: string;
          income_paise: string;
        }[];
      };
      analytics_by_category: {
        Args: { p_from: string; p_to: string; p_workspace_id: string };
        Returns: {
          amount_paise: string;
          category_id: string;
          kind: string;
        }[];
      };
      analytics_flows: {
        Args: { p_bucket: string; p_from: string; p_to: string; p_workspace_id: string };
        Returns: {
          bucket_start: string;
          expense_paise: string;
          income_paise: string;
          investment_gain_paise: string;
        }[];
      };
      archive_account: {
        Args: { p_account_id: string; p_workspace_id: string };
        Returns: undefined;
      };
      archive_budget: {
        Args: { p_budget_id: string; p_workspace_id: string };
        Returns: undefined;
      };
      archive_category: {
        Args: { p_category_id: string; p_workspace_id: string };
        Returns: undefined;
      };
      archive_holding: {
        Args: { p_holding_id: string; p_workspace_id: string };
        Returns: undefined;
      };
      archive_payment_instrument: {
        Args: { p_instrument_id: string; p_workspace_id: string };
        Returns: undefined;
      };
      budget_progress: {
        Args: { p_budget_id?: string; p_on?: string; p_workspace_id: string };
        Returns: {
          budget_id: string;
          category_id: string;
          limit_paise: string;
          period_end: string;
          period_start: string;
          remaining_paise: string;
          state: string;
          used_paise: string;
          utilization_bp: number;
        }[];
      };
      buy_holding: {
        Args: {
          p_amount_paise: number;
          p_effective_date: string;
          p_fees_paise: number;
          p_from_account_id: string;
          p_holding_id: string;
          p_idempotency_key: string;
          p_note: string;
          p_units_micro: number;
          p_workspace_id: string;
        };
        Returns: string;
      };
      cancel_import: {
        Args: { p_batch_id: string; p_workspace_id: string };
        Returns: undefined;
      };
      cash_flow_by_month: {
        Args: { p_from: string; p_to: string; p_workspace_id: string };
        Returns: {
          expense_paise: string;
          income_paise: string;
          month: string;
        }[];
      };
      change_member_role: {
        Args: {
          p_role: Database["public"]["Enums"]["workspace_role"];
          p_user_id: string;
          p_workspace_id: string;
        };
        Returns: undefined;
      };
      close_workspace: { Args: { p_workspace_id: string }; Returns: undefined };
      commit_import: {
        Args: { p_batch_id: string; p_idempotency_key: string; p_workspace_id: string };
        Returns: string;
      };
      consume_rate_limit: {
        Args: { p_key: string; p_limit: number; p_window_seconds: number };
        Returns: boolean;
      };
      contributions_by_member: {
        Args: { p_from?: string; p_to?: string; p_workspace_id: string };
        Returns: {
          contributed_paise: string;
          member_id: string;
        }[];
      };
      create_account: {
        Args: {
          p_credit_limit_paise?: number;
          p_idempotency_key: string;
          p_institution_label?: string;
          p_name: string;
          p_opening_balance_paise: number;
          p_opening_date: string;
          p_type: Database["public"]["Enums"]["account_type"];
          p_workspace_id: string;
        };
        Returns: string;
      };
      create_budget: {
        Args: {
          p_categories: Json;
          p_ends_on: string;
          p_idempotency_key: string;
          p_name: string;
          p_overall_limit_paise: number;
          p_period: Database["public"]["Enums"]["budget_period"];
          p_starts_on: string;
          p_warn_at_percent: number;
          p_workspace_id: string;
        };
        Returns: string;
      };
      create_category: {
        Args: {
          p_kind: Database["public"]["Enums"]["category_kind"];
          p_name: string;
          p_parent_id?: string;
          p_workspace_id: string;
        };
        Returns: string;
      };
      create_goal: {
        Args: {
          p_account_id: string;
          p_idempotency_key: string;
          p_name: string;
          p_target_date: string;
          p_target_paise: number;
          p_workspace_id: string;
        };
        Returns: string;
      };
      create_holding: {
        Args: {
          p_account_id: string;
          p_asset_class: Database["public"]["Enums"]["investment_asset_class"];
          p_idempotency_key: string;
          p_name: string;
          p_workspace_id: string;
        };
        Returns: string;
      };
      create_import: {
        Args: {
          p_account_id: string;
          p_file_name: string;
          p_fingerprint: string;
          p_idempotency_key: string;
          p_mapping: Json;
          p_rows: Json;
          p_workspace_id: string;
        };
        Returns: string;
      };
      create_invitation: {
        Args: {
          p_email: string;
          p_role: Database["public"]["Enums"]["workspace_role"];
          p_workspace_id: string;
        };
        Returns: {
          expires_at: string;
          invitation_id: string;
          token: string;
        }[];
      };
      create_payment_instrument: {
        Args: {
          p_label: string;
          p_last4?: string;
          p_linked_account_id: string;
          p_type: Database["public"]["Enums"]["instrument_type"];
          p_workspace_id: string;
        };
        Returns: string;
      };
      create_shared_workspace: {
        Args: {
          p_idempotency_key: string;
          p_name: string;
          p_type: Database["public"]["Enums"]["workspace_type"];
        };
        Returns: string;
      };
      decline_invitation: { Args: { p_token: string }; Returns: undefined };
      delete_my_account: { Args: { p_confirm_email: string }; Returns: Json };
      deposit_to_goal: {
        Args: {
          p_amount_paise: number;
          p_effective_date: string;
          p_from_account_id?: string;
          p_goal_id: string;
          p_idempotency_key: string;
          p_note: string;
          p_personal_account_id?: string;
          p_workspace_id: string;
        };
        Returns: string;
      };
      ensure_personal_workspace: { Args: Record<PropertyKey, never>; Returns: string };
      holding_positions: {
        Args: { p_workspace_id: string };
        Returns: {
          account_id: string;
          asset_class: Database["public"]["Enums"]["investment_asset_class"];
          cost_paise: string;
          first_bought_on: string;
          holding_id: string;
          income_paise: string;
          name: string;
          realized_paise: string;
          status: Database["public"]["Enums"]["account_status"];
          units_micro: string;
          valuation_paise: string;
          valued_on: string;
        }[];
      };
      leave_workspace: { Args: { p_workspace_id: string }; Returns: undefined };
      link_settlement_account: {
        Args: {
          p_account_id: string;
          p_idempotency_key: string;
          p_settlement_id: string;
          p_workspace_id: string;
        };
        Returns: string;
      };
      member_balances: {
        Args: { p_workspace_id: string };
        Returns: {
          member_id: string;
          net_paise: string;
          paid_paise: string;
          settled_in_paise: string;
          settled_out_paise: string;
          share_paise: string;
        }[];
      };
      net_worth_series: {
        Args: { p_from: string; p_to: string; p_workspace_id: string };
        Returns: {
          bank_paise: string;
          cash_paise: string;
          investments_market_paise: string;
          investments_paise: string;
          liabilities_paise: string;
          month_end: string;
          net_worth_market_paise: string;
          net_worth_paise: string;
          other_assets_paise: string;
        }[];
      };
      pairwise_balances: {
        Args: { p_workspace_id: string };
        Returns: {
          amount_paise: string;
          creditor_id: string;
          debtor_id: string;
        }[];
      };
      pay_credit_card: {
        Args: {
          p_amount_paise: number;
          p_card_account_id: string;
          p_description: string;
          p_effective_date: string;
          p_from_account_id: string;
          p_idempotency_key: string;
          p_workspace_id: string;
        };
        Returns: string;
      };
      preview_invitation: {
        Args: { p_token: string };
        Returns: {
          already_member: boolean;
          email_bound: boolean;
          email_matches: boolean;
          expires_at: string;
          inviter_name: string;
          role: Database["public"]["Enums"]["workspace_role"];
          workspace_name: string;
          workspace_type: Database["public"]["Enums"]["workspace_type"];
        }[];
      };
      purge_stale_imports: { Args: { p_workspace_id: string }; Returns: number };
      reconcile_account: {
        Args: {
          p_account_id: string;
          p_actual_balance_paise: number;
          p_effective_date: string;
          p_idempotency_key: string;
          p_reason: string;
          p_workspace_id: string;
        };
        Returns: string;
      };
      record_contribution: {
        Args: {
          p_amount_paise: number;
          p_contributor_id?: string;
          p_description: string;
          p_effective_date: string;
          p_idempotency_key: string;
          p_pooled_account_id: string;
          p_source_account_id?: string;
          p_workspace_id: string;
        };
        Returns: string;
      };
      record_expense: {
        Args: {
          p_amount_paise: number;
          p_category_id?: string;
          p_description: string;
          p_effective_date: string;
          p_funding_account_id: string;
          p_idempotency_key: string;
          p_payment_instrument_id?: string;
          p_workspace_id: string;
        };
        Returns: string;
      };
      record_holding_income: {
        Args: {
          p_amount_paise: number;
          p_effective_date: string;
          p_holding_id: string;
          p_idempotency_key: string;
          p_income_type: string;
          p_note: string;
          p_to_account_id: string;
          p_workspace_id: string;
        };
        Returns: string;
      };
      record_income: {
        Args: {
          p_account_id: string;
          p_amount_paise: number;
          p_category_id?: string;
          p_description: string;
          p_effective_date: string;
          p_idempotency_key: string;
          p_workspace_id: string;
        };
        Returns: string;
      };
      record_investment_purchase: {
        Args: {
          p_amount_paise: number;
          p_description: string;
          p_effective_date: string;
          p_fees_paise: number;
          p_from_account_id: string;
          p_idempotency_key: string;
          p_investment_account_id: string;
          p_workspace_id: string;
        };
        Returns: string;
      };
      record_investment_sale: {
        Args: {
          p_cost_basis_paise: number;
          p_description: string;
          p_effective_date: string;
          p_idempotency_key: string;
          p_investment_account_id: string;
          p_proceeds_paise: number;
          p_to_account_id: string;
          p_workspace_id: string;
        };
        Returns: string;
      };
      record_loan_disbursement: {
        Args: {
          p_amount_paise: number;
          p_description: string;
          p_effective_date: string;
          p_idempotency_key: string;
          p_loan_account_id: string;
          p_to_account_id: string;
          p_workspace_id: string;
        };
        Returns: string;
      };
      record_loan_repayment: {
        Args: {
          p_description: string;
          p_effective_date: string;
          p_fees_paise: number;
          p_from_account_id: string;
          p_idempotency_key: string;
          p_interest_paise: number;
          p_loan_account_id: string;
          p_principal_paise: number;
          p_workspace_id: string;
        };
        Returns: string;
      };
      record_refund: {
        Args: {
          p_amount_paise: number;
          p_description: string;
          p_effective_date: string;
          p_idempotency_key: string;
          p_original_journal_id: string;
          p_workspace_id: string;
        };
        Returns: string;
      };
      record_settlement: {
        Args: {
          p_amount_paise: number;
          p_effective_date: string;
          p_from_id: string;
          p_idempotency_key: string;
          p_note: string;
          p_personal_account_id?: string;
          p_to_id: string;
          p_workspace_id: string;
        };
        Returns: string;
      };
      record_split_expense: {
        Args: {
          p_amount_paise: number;
          p_category_id: string;
          p_description: string;
          p_effective_date: string;
          p_idempotency_key: string;
          p_method: Database["public"]["Enums"]["split_method"];
          p_participants: Json;
          p_payer_id: string;
          p_source_account_id?: string;
          p_workspace_id: string;
        };
        Returns: string;
      };
      record_transfer: {
        Args: {
          p_amount_paise: number;
          p_description: string;
          p_effective_date: string;
          p_from_account_id: string;
          p_idempotency_key: string;
          p_to_account_id: string;
          p_workspace_id: string;
        };
        Returns: string;
      };
      remove_member: {
        Args: { p_user_id: string; p_workspace_id: string };
        Returns: undefined;
      };
      resend_invitation: {
        Args: { p_invitation_id: string };
        Returns: {
          expires_at: string;
          invitation_id: string;
          token: string;
        }[];
      };
      reverse_contribution: {
        Args: {
          p_effective_date?: string;
          p_idempotency_key: string;
          p_journal_id: string;
          p_reason: string;
          p_workspace_id: string;
        };
        Returns: string;
      };
      reverse_import: {
        Args: {
          p_batch_id: string;
          p_effective_date?: string;
          p_reason: string;
          p_workspace_id: string;
        };
        Returns: number;
      };
      reverse_journal: {
        Args: {
          p_effective_date?: string;
          p_idempotency_key: string;
          p_journal_id: string;
          p_reason: string;
          p_workspace_id: string;
        };
        Returns: string;
      };
      reverse_settlement: {
        Args: { p_reason: string; p_settlement_id: string; p_workspace_id: string };
        Returns: undefined;
      };
      reverse_split_expense: {
        Args: {
          p_effective_date?: string;
          p_idempotency_key: string;
          p_journal_id: string;
          p_reason: string;
          p_workspace_id: string;
        };
        Returns: string;
      };
      revoke_invitation: { Args: { p_invitation_id: string }; Returns: undefined };
      savings_goal_progress: {
        Args: { p_workspace_id: string };
        Returns: {
          account_balance_paise: string;
          account_saved_paise: string;
          deposited_paise: string;
          goal_id: string;
          saved_paise: string;
          withdrawn_paise: string;
        }[];
      };
      sell_holding: {
        Args: {
          p_effective_date: string;
          p_holding_id: string;
          p_idempotency_key: string;
          p_note: string;
          p_proceeds_paise: number;
          p_to_account_id: string;
          p_units_micro: number;
          p_workspace_id: string;
        };
        Returns: string;
      };
      set_goal_status: {
        Args: {
          p_goal_id: string;
          p_status: Database["public"]["Enums"]["goal_status"];
          p_workspace_id: string;
        };
        Returns: undefined;
      };
      totals_by_category: {
        Args: {
          p_from: string;
          p_kind?: Database["public"]["Enums"]["category_kind"];
          p_to: string;
          p_workspace_id: string;
        };
        Returns: {
          amount_paise: string;
          category_id: string;
          category_name: string;
          parent_id: string;
        }[];
      };
      transfer_ownership: {
        Args: { p_new_owner_id: string; p_workspace_id: string };
        Returns: undefined;
      };
      update_budget: {
        Args: {
          p_budget_id: string;
          p_categories: Json;
          p_name: string;
          p_overall_limit_paise: number;
          p_warn_at_percent: number;
          p_workspace_id: string;
        };
        Returns: undefined;
      };
      update_goal: {
        Args: {
          p_goal_id: string;
          p_name: string;
          p_target_date: string;
          p_target_paise: number;
          p_workspace_id: string;
        };
        Returns: undefined;
      };
      update_holding: {
        Args: {
          p_asset_class: Database["public"]["Enums"]["investment_asset_class"];
          p_holding_id: string;
          p_name: string;
          p_workspace_id: string;
        };
        Returns: undefined;
      };
      update_import_rows: {
        Args: { p_batch_id: string; p_changes: Json; p_workspace_id: string };
        Returns: number;
      };
      update_workspace: {
        Args: { p_name: string; p_workspace_id: string };
        Returns: undefined;
      };
      withdraw_from_goal: {
        Args: {
          p_amount_paise: number;
          p_effective_date: string;
          p_goal_id: string;
          p_idempotency_key: string;
          p_note: string;
          p_to_account_id: string;
          p_workspace_id: string;
        };
        Returns: string;
      };
      workspace_member_directory: {
        Args: { p_workspace_id: string };
        Returns: {
          display_name: string;
          joined_at: string;
          removed_at: string;
          role: Database["public"]["Enums"]["workspace_role"];
          status: Database["public"]["Enums"]["membership_status"];
          user_id: string;
        }[];
      };
    };
    Enums: {
      account_status: "active" | "archived";
      account_type:
        | "bank"
        | "cash"
        | "credit_card"
        | "loan"
        | "investment"
        | "other_asset"
        | "other_liability";
      budget_period: "monthly" | "custom";
      budget_status: "active" | "archived";
      category_kind: "income" | "expense";
      goal_movement: "deposit" | "withdrawal";
      goal_status: "active" | "completed" | "archived";
      import_row_kind: "expense" | "income" | "transfer" | "skip";
      import_row_status: "ready" | "duplicate" | "invalid";
      import_status: "draft" | "committed" | "cancelled" | "reversed";
      instrument_type: "upi" | "debit_card" | "other";
      investment_asset_class:
        | "shares"
        | "mutual_fund"
        | "etf"
        | "bond"
        | "fixed_deposit"
        | "ppf"
        | "epf"
        | "nps"
        | "gold"
        | "other";
      investment_txn_kind: "buy" | "sell" | "income" | "adjustment";
      journal_event_type:
        | "opening_balance"
        | "income"
        | "expense"
        | "transfer"
        | "credit_card_purchase"
        | "credit_card_payment"
        | "loan_disbursement"
        | "loan_repayment"
        | "investment_purchase"
        | "investment_sale"
        | "adjustment"
        | "reversal"
        | "refund"
        | "contribution"
        | "expense_for_shared"
        | "settlement";
      journal_status: "posted" | "reversed";
      ledger_nominal:
        | "opening_balance_equity"
        | "income"
        | "expense"
        | "adjustment"
        | "investment_gain"
        | "investment_loss"
        | "member_contribution"
        | "contribution_to_shared"
        | "member_paid"
        | "shared_balance";
      ledger_side: "debit" | "credit";
      membership_status: "active" | "removed";
      settlement_status: "posted" | "reversed";
      split_method: "equal" | "exact" | "percentage" | "weights";
      split_status: "active" | "void";
      workspace_role: "owner" | "admin" | "member";
      workspace_status: "active" | "closed";
      workspace_type: "personal" | "duo" | "group";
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
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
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
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {
      account_status: ["active", "archived"],
      account_type: [
        "bank",
        "cash",
        "credit_card",
        "loan",
        "investment",
        "other_asset",
        "other_liability",
      ],
      budget_period: ["monthly", "custom"],
      budget_status: ["active", "archived"],
      category_kind: ["income", "expense"],
      goal_movement: ["deposit", "withdrawal"],
      goal_status: ["active", "completed", "archived"],
      import_row_kind: ["expense", "income", "transfer", "skip"],
      import_row_status: ["ready", "duplicate", "invalid"],
      import_status: ["draft", "committed", "cancelled", "reversed"],
      instrument_type: ["upi", "debit_card", "other"],
      investment_asset_class: [
        "shares",
        "mutual_fund",
        "etf",
        "bond",
        "fixed_deposit",
        "ppf",
        "epf",
        "nps",
        "gold",
        "other",
      ],
      investment_txn_kind: ["buy", "sell", "income", "adjustment"],
      journal_event_type: [
        "opening_balance",
        "income",
        "expense",
        "transfer",
        "credit_card_purchase",
        "credit_card_payment",
        "loan_disbursement",
        "loan_repayment",
        "investment_purchase",
        "investment_sale",
        "adjustment",
        "reversal",
        "refund",
        "contribution",
        "expense_for_shared",
        "settlement",
      ],
      journal_status: ["posted", "reversed"],
      ledger_nominal: [
        "opening_balance_equity",
        "income",
        "expense",
        "adjustment",
        "investment_gain",
        "investment_loss",
        "member_contribution",
        "contribution_to_shared",
        "member_paid",
        "shared_balance",
      ],
      ledger_side: ["debit", "credit"],
      membership_status: ["active", "removed"],
      settlement_status: ["posted", "reversed"],
      split_method: ["equal", "exact", "percentage", "weights"],
      split_status: ["active", "void"],
      workspace_role: ["owner", "admin", "member"],
      workspace_status: ["active", "closed"],
      workspace_type: ["personal", "duo", "group"],
    },
  },
} as const;
