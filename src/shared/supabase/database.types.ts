export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.1"
  }
  public: {
    Tables: {
      account_digit_aliases: {
        Row: {
          account_id: string
          created_at: string
          expiry_date: string | null
          is_current: boolean
          last4: string
          network: string | null
          source: string
          user_id: string
        }
        Insert: {
          account_id: string
          created_at?: string
          expiry_date?: string | null
          is_current?: boolean
          last4: string
          network?: string | null
          source: string
          user_id: string
        }
        Update: {
          account_id?: string
          created_at?: string
          expiry_date?: string | null
          is_current?: boolean
          last4?: string
          network?: string | null
          source?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_digit_aliases_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      accounts: {
        Row: {
          card_base: string
          card_finish: string
          card_shape_intensity: number
          color: string | null
          color_secondary: string | null
          created_at: string | null
          credit_limit: number | null
          currency: Database["public"]["Enums"]["currency_code"] | null
          current_balance: number | null
          custom_pattern: Database["public"]["Enums"]["custom_pattern"] | null
          custom_text_theme:
            | Database["public"]["Enums"]["custom_text_theme"]
            | null
          cutoff_day: number | null
          expiry_date: string | null
          id: string
          include_in_net_worth: boolean
          initial_balance: number
          institution_id: string | null
          is_active: boolean | null
          last_4_digits: string | null
          linked_card_id: string | null
          name: string
          network: string | null
          payoff_day: number | null
          savings_goal: number | null
          type: Database["public"]["Enums"]["account_type"]
          updated_at: string | null
          user_id: string
        }
        Insert: {
          card_base?: string
          card_finish?: string
          card_shape_intensity?: number
          color?: string | null
          color_secondary?: string | null
          created_at?: string | null
          credit_limit?: number | null
          currency?: Database["public"]["Enums"]["currency_code"] | null
          current_balance?: number | null
          custom_pattern?: Database["public"]["Enums"]["custom_pattern"] | null
          custom_text_theme?:
            | Database["public"]["Enums"]["custom_text_theme"]
            | null
          cutoff_day?: number | null
          expiry_date?: string | null
          id?: string
          include_in_net_worth?: boolean
          initial_balance?: number
          institution_id?: string | null
          is_active?: boolean | null
          last_4_digits?: string | null
          linked_card_id?: string | null
          name: string
          network?: string | null
          payoff_day?: number | null
          savings_goal?: number | null
          type: Database["public"]["Enums"]["account_type"]
          updated_at?: string | null
          user_id: string
        }
        Update: {
          card_base?: string
          card_finish?: string
          card_shape_intensity?: number
          color?: string | null
          color_secondary?: string | null
          created_at?: string | null
          credit_limit?: number | null
          currency?: Database["public"]["Enums"]["currency_code"] | null
          current_balance?: number | null
          custom_pattern?: Database["public"]["Enums"]["custom_pattern"] | null
          custom_text_theme?:
            | Database["public"]["Enums"]["custom_text_theme"]
            | null
          cutoff_day?: number | null
          expiry_date?: string | null
          id?: string
          include_in_net_worth?: boolean
          initial_balance?: number
          institution_id?: string | null
          is_active?: boolean | null
          last_4_digits?: string | null
          linked_card_id?: string | null
          name?: string
          network?: string | null
          payoff_day?: number | null
          savings_goal?: number | null
          type?: Database["public"]["Enums"]["account_type"]
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "accounts_institution_id_fkey"
            columns: ["institution_id"]
            isOneToOne: false
            referencedRelation: "institutions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "accounts_linked_card_id_fkey"
            columns: ["linked_card_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      card_statements: {
        Row: {
          card_id: string
          created_at: string
          cutoff_date: string
          id: string
          minimum_payment_primary: number | null
          minimum_payment_secondary: number | null
          source: string
          statement_balance_primary: number | null
          statement_balance_secondary: number | null
          updated_at: string
          user_id: string
        }
        Insert: {
          card_id: string
          created_at?: string
          cutoff_date: string
          id?: string
          minimum_payment_primary?: number | null
          minimum_payment_secondary?: number | null
          source?: string
          statement_balance_primary?: number | null
          statement_balance_secondary?: number | null
          updated_at?: string
          user_id: string
        }
        Update: {
          card_id?: string
          created_at?: string
          cutoff_date?: string
          id?: string
          minimum_payment_primary?: number | null
          minimum_payment_secondary?: number | null
          source?: string
          statement_balance_primary?: number | null
          statement_balance_secondary?: number | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "card_statements_card_id_fkey"
            columns: ["card_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      categories: {
        Row: {
          color: string | null
          created_at: string | null
          icon: string | null
          id: string
          key: string | null
          name: string
          parent_id: string | null
          type: Database["public"]["Enums"]["transaction_type"] | null
          user_id: string | null
        }
        Insert: {
          color?: string | null
          created_at?: string | null
          icon?: string | null
          id?: string
          key?: string | null
          name: string
          parent_id?: string | null
          type?: Database["public"]["Enums"]["transaction_type"] | null
          user_id?: string | null
        }
        Update: {
          color?: string | null
          created_at?: string | null
          icon?: string | null
          id?: string
          key?: string | null
          name?: string
          parent_id?: string | null
          type?: Database["public"]["Enums"]["transaction_type"] | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "categories_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
        ]
      }
      inbound_emails: {
        Row: {
          attempts: number
          bank_id: string | null
          body_text: string | null
          confidence: number | null
          confirmation_url: string | null
          dedupe_key: string
          event: Json | null
          from_address: string | null
          id: string
          last_error: string | null
          parser_version: string | null
          processed_at: string | null
          purged_at: string | null
          reason: string | null
          received_at: string
          sent_at: string | null
          status: string
          storage_path: string | null
          subject: string
          template_id: string | null
          trace: Json | null
          transaction_id: string | null
          user_id: string
        }
        Insert: {
          attempts?: number
          bank_id?: string | null
          body_text?: string | null
          confidence?: number | null
          confirmation_url?: string | null
          dedupe_key: string
          event?: Json | null
          from_address?: string | null
          id?: string
          last_error?: string | null
          parser_version?: string | null
          processed_at?: string | null
          purged_at?: string | null
          reason?: string | null
          received_at?: string
          sent_at?: string | null
          status?: string
          storage_path?: string | null
          subject?: string
          template_id?: string | null
          trace?: Json | null
          transaction_id?: string | null
          user_id: string
        }
        Update: {
          attempts?: number
          bank_id?: string | null
          body_text?: string | null
          confidence?: number | null
          confirmation_url?: string | null
          dedupe_key?: string
          event?: Json | null
          from_address?: string | null
          id?: string
          last_error?: string | null
          parser_version?: string | null
          processed_at?: string | null
          purged_at?: string | null
          reason?: string | null
          received_at?: string
          sent_at?: string | null
          status?: string
          storage_path?: string | null
          subject?: string
          template_id?: string | null
          trace?: Json | null
          transaction_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "inbound_emails_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      institutions: {
        Row: {
          brand_color_primary: string | null
          brand_color_secondary: string | null
          card_pattern: Database["public"]["Enums"]["custom_pattern"] | null
          created_at: string | null
          exchange_rate_adjustment: number | null
          exchange_rate_buy_adjustment: number | null
          id: string
          logo_url: string | null
          name: string
          text_theme: Database["public"]["Enums"]["custom_text_theme"] | null
        }
        Insert: {
          brand_color_primary?: string | null
          brand_color_secondary?: string | null
          card_pattern?: Database["public"]["Enums"]["custom_pattern"] | null
          created_at?: string | null
          exchange_rate_adjustment?: number | null
          exchange_rate_buy_adjustment?: number | null
          id?: string
          logo_url?: string | null
          name: string
          text_theme?: Database["public"]["Enums"]["custom_text_theme"] | null
        }
        Update: {
          brand_color_primary?: string | null
          brand_color_secondary?: string | null
          card_pattern?: Database["public"]["Enums"]["custom_pattern"] | null
          created_at?: string | null
          exchange_rate_adjustment?: number | null
          exchange_rate_buy_adjustment?: number | null
          id?: string
          logo_url?: string | null
          name?: string
          text_theme?: Database["public"]["Enums"]["custom_text_theme"] | null
        }
        Relationships: []
      }
      merchant_catalog: {
        Row: {
          category_key: string
          label: string | null
          pattern: string
        }
        Insert: {
          category_key: string
          label?: string | null
          pattern: string
        }
        Update: {
          category_key?: string
          label?: string | null
          pattern?: string
        }
        Relationships: []
      }
      merchant_rules: {
        Row: {
          category_id: string | null
          label: string | null
          last_applied_count: number
          match_key: string
          tag_ids: string[]
          tx_type: Database["public"]["Enums"]["transaction_type"]
          updated_at: string
          user_id: string
        }
        Insert: {
          category_id?: string | null
          label?: string | null
          last_applied_count?: number
          match_key: string
          tag_ids?: string[]
          tx_type: Database["public"]["Enums"]["transaction_type"]
          updated_at?: string
          user_id: string
        }
        Update: {
          category_id?: string | null
          label?: string | null
          last_applied_count?: number
          match_key?: string
          tag_ids?: string[]
          tx_type?: Database["public"]["Enums"]["transaction_type"]
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          avatar_url: string | null
          bio: string | null
          card_unlocks: Json
          currency_preference:
            | Database["public"]["Enums"]["currency_code"]
            | null
          full_name: string | null
          id: string
          language: string
          monthly_savings_goal: number | null
          onboarding_completed: boolean | null
          phone: number | null
          primary_account_id: string | null
          theme_preference: string
          tour_completed: boolean
          updated_at: string | null
        }
        Insert: {
          avatar_url?: string | null
          bio?: string | null
          card_unlocks?: Json
          currency_preference?:
            | Database["public"]["Enums"]["currency_code"]
            | null
          full_name?: string | null
          id: string
          language: string
          monthly_savings_goal?: number | null
          onboarding_completed?: boolean | null
          phone?: number | null
          primary_account_id?: string | null
          theme_preference: string
          tour_completed?: boolean
          updated_at?: string | null
        }
        Update: {
          avatar_url?: string | null
          bio?: string | null
          card_unlocks?: Json
          currency_preference?:
            | Database["public"]["Enums"]["currency_code"]
            | null
          full_name?: string | null
          id?: string
          language?: string
          monthly_savings_goal?: number | null
          onboarding_completed?: boolean | null
          phone?: number | null
          primary_account_id?: string | null
          theme_preference: string
          tour_completed?: boolean
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "profiles_primary_account_id_fkey"
            columns: ["primary_account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      // Written only by functions (20261215100000_scheduled_transactions.sql); read through RLS.
      scheduled_occurrences: {
        Row: {
          amount: number | null
          created_at: string
          due_date: string
          id: string
          reason_code: string | null
          reason_params: Json
          resolved_at: string | null
          schedule_id: string
          status: string
          transaction_id: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          amount?: number | null
          created_at?: string
          due_date?: string
          id?: string
          reason_code?: string | null
          reason_params?: Json
          resolved_at?: string | null
          schedule_id?: string
          status?: string
          transaction_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Update: {
          amount?: number | null
          created_at?: string
          due_date?: string
          id?: string
          reason_code?: string | null
          reason_params?: Json
          resolved_at?: string | null
          schedule_id?: string
          status?: string
          transaction_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      // Written only by functions (20261215100000_scheduled_transactions.sql); read through RLS.
      scheduled_transactions: {
        Row: {
          account_id: string
          amount: number
          category_id: string | null
          client_id: string
          created_at: string
          description: string
          ends_on: string | null
          ended_at: string | null
          frequency: string
          generate_from: string
          id: string
          mode: string
          month_day: number | null
          pause_reason: string | null
          paused_at: string | null
          payment_method: Database["public"]["Enums"]["payment_method"] | null
          starts_on: string
          tag_ids: string[]
          transfer_to_account_id: string | null
          type: Database["public"]["Enums"]["transaction_type"]
          updated_at: string
          user_id: string
          weekdays: number[] | null
        }
        Insert: {
          account_id?: string
          amount?: number
          category_id?: string | null
          client_id?: string
          created_at?: string
          description?: string
          ends_on?: string | null
          ended_at?: string | null
          frequency?: string
          generate_from?: string
          id?: string
          mode?: string
          month_day?: number | null
          pause_reason?: string | null
          paused_at?: string | null
          payment_method?: Database["public"]["Enums"]["payment_method"] | null
          starts_on?: string
          tag_ids?: string[]
          transfer_to_account_id?: string | null
          type?: Database["public"]["Enums"]["transaction_type"]
          updated_at?: string
          user_id?: string
          weekdays?: number[] | null
        }
        Update: {
          account_id?: string
          amount?: number
          category_id?: string | null
          client_id?: string
          created_at?: string
          description?: string
          ends_on?: string | null
          ended_at?: string | null
          frequency?: string
          generate_from?: string
          id?: string
          mode?: string
          month_day?: number | null
          pause_reason?: string | null
          paused_at?: string | null
          payment_method?: Database["public"]["Enums"]["payment_method"] | null
          starts_on?: string
          tag_ids?: string[]
          transfer_to_account_id?: string | null
          type?: Database["public"]["Enums"]["transaction_type"]
          updated_at?: string
          user_id?: string
          weekdays?: number[] | null
        }
        Relationships: []
      }
      statement_imports: {
        Row: {
          account_id: string
          applied_at: string | null
          bank_code: string | null
          closing_balance: number | null
          created_at: string
          currency: string
          id: string
          lines_added: number
          lines_matched: number
          opening_balance: number | null
          period_end: string
          period_start: string
          source_email_id: string | null
          source_format: string
          status: string
          user_id: string
        }
        Insert: {
          account_id: string
          applied_at?: string | null
          bank_code?: string | null
          closing_balance?: number | null
          created_at?: string
          currency: string
          id?: string
          lines_added?: number
          lines_matched?: number
          opening_balance?: number | null
          period_end: string
          period_start: string
          source_email_id?: string | null
          source_format: string
          status?: string
          user_id: string
        }
        Update: {
          account_id?: string
          applied_at?: string | null
          bank_code?: string | null
          closing_balance?: number | null
          created_at?: string
          currency?: string
          id?: string
          lines_added?: number
          lines_matched?: number
          opening_balance?: number | null
          period_end?: string
          period_start?: string
          source_email_id?: string | null
          source_format?: string
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "statement_imports_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "statement_imports_source_email_id_fkey"
            columns: ["source_email_id"]
            isOneToOne: false
            referencedRelation: "inbound_emails"
            referencedColumns: ["id"]
          },
        ]
      }
      tags: {
        Row: {
          auto_key: string | null
          id: string
          name: string
          user_id: string
        }
        Insert: {
          auto_key?: string | null
          id?: string
          name: string
          user_id: string
        }
        Update: {
          auto_key?: string | null
          id?: string
          name?: string
          user_id?: string
        }
        Relationships: []
      }
      tax_rule_exemptions: {
        Row: {
          code: string
          legal_ref: string
          transfer_kind: string
        }
        Insert: {
          code: string
          legal_ref: string
          transfer_kind: string
        }
        Update: {
          code?: string
          legal_ref?: string
          transfer_kind?: string
        }
        Relationships: []
      }
      tax_rules: {
        Row: {
          code: string
          created_at: string
          effective_from: string
          effective_to: string | null
          id: string
          legal_ref: string
          rate: number
        }
        Insert: {
          code: string
          created_at?: string
          effective_from: string
          effective_to?: string | null
          id?: string
          legal_ref: string
          rate: number
        }
        Update: {
          code?: string
          created_at?: string
          effective_from?: string
          effective_to?: string | null
          id?: string
          legal_ref?: string
          rate?: number
        }
        Relationships: []
      }
      transaction_items: {
        Row: {
          category_id: string | null
          created_at: string | null
          discount_amount: number | null
          id: string
          name: string
          quantity: number | null
          tax_amount: number | null
          tax_rule_id: string | null
          tax_type: Database["public"]["Enums"]["tax_type"] | null
          total_price: number | null
          transaction_id: string
          unit_price: number
        }
        Insert: {
          category_id?: string | null
          created_at?: string | null
          discount_amount?: number | null
          id?: string
          name: string
          quantity?: number | null
          tax_amount?: number | null
          tax_rule_id?: string | null
          tax_type?: Database["public"]["Enums"]["tax_type"] | null
          total_price?: number | null
          transaction_id: string
          unit_price: number
        }
        Update: {
          category_id?: string | null
          created_at?: string | null
          discount_amount?: number | null
          id?: string
          name?: string
          quantity?: number | null
          tax_amount?: number | null
          tax_rule_id?: string | null
          tax_type?: Database["public"]["Enums"]["tax_type"] | null
          total_price?: number | null
          transaction_id?: string
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "transaction_items_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transaction_items_tax_rule_id_fkey"
            columns: ["tax_rule_id"]
            isOneToOne: false
            referencedRelation: "tax_rules"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transaction_items_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      transaction_tags: {
        Row: {
          tag_id: string
          transaction_id: string
        }
        Insert: {
          tag_id: string
          transaction_id: string
        }
        Update: {
          tag_id?: string
          transaction_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "transaction_tags_tag_id_fkey"
            columns: ["tag_id"]
            isOneToOne: false
            referencedRelation: "tags"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transaction_tags_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      transactions: {
        Row: {
          account_id: string
          amount: number
          category_id: string | null
          created_at: string | null
          date: string
          description: string
          exchange_rate: number | null
          exclude_from_reports: boolean | null
          id: string
          is_balance_adjustment: boolean
          match_key: string | null
          origin: string
          payment_method: Database["public"]["Enums"]["payment_method"] | null
          source_email_id: string | null
          status: Database["public"]["Enums"]["transaction_status"] | null
          target_amount: number | null
          transfer_kind: string | null
          transfer_to_account_id: string | null
          type: Database["public"]["Enums"]["transaction_type"]
          updated_at: string
          user_id: string
        }
        Insert: {
          account_id: string
          amount: number
          category_id?: string | null
          created_at?: string | null
          date: string
          description: string
          exchange_rate?: number | null
          exclude_from_reports?: boolean | null
          id?: string
          is_balance_adjustment?: boolean
          match_key?: string | null
          origin?: string
          payment_method?: Database["public"]["Enums"]["payment_method"] | null
          source_email_id?: string | null
          status?: Database["public"]["Enums"]["transaction_status"] | null
          target_amount?: number | null
          transfer_kind?: string | null
          transfer_to_account_id?: string | null
          type: Database["public"]["Enums"]["transaction_type"]
          updated_at?: string
          user_id: string
        }
        Update: {
          account_id?: string
          amount?: number
          category_id?: string | null
          created_at?: string | null
          date?: string
          description?: string
          exchange_rate?: number | null
          exclude_from_reports?: boolean | null
          id?: string
          is_balance_adjustment?: boolean
          match_key?: string | null
          origin?: string
          payment_method?: Database["public"]["Enums"]["payment_method"] | null
          source_email_id?: string | null
          status?: Database["public"]["Enums"]["transaction_status"] | null
          target_amount?: number | null
          transfer_kind?: string | null
          transfer_to_account_id?: string | null
          type?: Database["public"]["Enums"]["transaction_type"]
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "transactions_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transactions_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transactions_transfer_to_account_id_fkey"
            columns: ["transfer_to_account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      list_transactions: {
        Args: {
          p_account_id?: string
          p_category_id?: string
          p_end_date?: string
          p_limit?: number
          p_offset?: number
          p_search?: string
          p_start_date?: string
          p_tag_id?: string
          p_type?: Database["public"]["Enums"]["transaction_type"]
        }
        Returns: Json
      }
      import_accounts: {
        Args: { p_dry_run?: boolean; p_rows: Json }
        Returns: Json
      }
      import_workbook: {
        Args: { p_accounts: Json; p_dry_run?: boolean; p_movements: Json }
        Returns: Json
      }
      save_account: { Args: { p: Json }; Returns: Json }
      save_account_card: {
        Args: {
          p_account_id: string
          p_expiry_date?: string
          p_last4: string
          p_network?: string
        }
        Returns: number
      }
      remove_account_card: {
        Args: { p_account_id: string }
        Returns: undefined
      }
      account_family: { Args: { p_account_id: string }; Returns: string[] }
      archive_account: { Args: { p_account_id: string }; Returns: undefined }
      delete_account: { Args: { p_account_id: string }; Returns: undefined }
      reactivate_account: { Args: { p_account_id: string }; Returns: undefined }
      retry_inbound_email: { Args: { p_email_id: string }; Returns: boolean }
      account_balance_at: {
        Args: { p_account_id: string; p_date: string }
        Returns: number
      }
      account_balance_check: {
        Args: { p_account_id?: string }
        Returns: {
          account_id: string
          adjustments: number
          computed_balance: number
          currency: string
          current_balance: number
          difference: number
          initial_balance: number
          last_movement: string
          movements: number
          name: string
          received_without_target: number
          transfers_without_tax_item: number
          type: string
        }[]
      }
      account_month_metrics: {
        Args: { p_account_id: string; p_month?: string }
        Returns: {
          first_uncategorized_id: string
          last_date: string
          last_description: string
          month_count: number
          month_inflow: number
          month_income: number
          month_outflow: number
          month_spend: number
          month_start: string
          prev_month_spend: number
          prev_same_day_spend: number
          uncategorized_count: number
        }[]
      }
      add_account_digits: {
        Args: { p_account_id: string; p_last4: string }
        Returns: number
      }
      card_payments_since: {
        Args: { p_account_id: string; p_date: string }
        Returns: number
      }
      classify_transfer: {
        Args: {
          p_description: string
          p_destination: string
          p_source: string
          p_type: Database["public"]["Enums"]["transaction_type"]
        }
        Returns: string
      }
      complete_onboarding: { Args: { p: Json }; Returns: string }
      confirm_own_transfer: {
        Args: { p_check_existing?: boolean; p_email_id: string }
        Returns: string
      }
      confirm_inbound_email: {
        Args: { p_check_existing?: boolean; p_email_id: string; p_tx: Json }
        Returns: string
      }
      create_credit_card: { Args: { p: Json }; Returns: string }
      credit_card_cycle: {
        Args: { p_card_id: string; p_today?: string }
        Returns: {
          days_to_due: number
          due_date: string
          last_cutoff: string
          minimum_payment_primary: number
          minimum_payment_secondary: number
          minimum_pending_primary: number
          minimum_pending_secondary: number
          next_cutoff: string
          paid_primary: number
          paid_secondary: number
          pending_primary: number
          pending_secondary: number
          primary_id: string
          secondary_id: string
          statement_balance_primary: number
          statement_balance_secondary: number
          statement_source: string
        }[]
      }
      credit_health: {
        Args: { p_currency?: string }
        Returns: {
          cards_counted: number
          cards_without_limit: number
          currency: string
          days_to_cutoff: number | null
          next_cutoff: string | null
          next_cutoff_account_id: string | null
          rate_missing: boolean
          total_limit: number | null
          total_used: number | null
          used_percent: number | null
        }[]
      }
      credit_card_summary: {
        Args: { p_card_id: string; p_usd_rate?: number }
        Returns: {
          available: number
          credit_limit: number
          currency: string
          debt_primary: number
          debt_secondary: number
          favor_primary: number
          favor_secondary: number
          primary_id: string
          secondary_id: string
          used_percent: number
        }[]
      }
      day_in_month: { Args: { p_day: number; p_ref: string }; Returns: string }
      delete_transaction: { Args: { p_id: string }; Returns: undefined }
      dismiss_inbound_email: {
        Args: { p_email_id: string }
        Returns: undefined
      }
      exchange_rate_quote: {
        Args: { p_institution: string; p_operation?: string }
        Returns: Json
      }
      inbound_email_body: { Args: { p_email_id: string }; Returns: Json }
      inbox_matches: {
        Args: { p_account_id?: string; p_email_id: string }
        Returns: {
          account_id: string
          amount: number
          category_id: string | null
          currency: string
          date: string
          description: string | null
          how: string
          origin: string
          transaction_id: string
          transfer_to_account_id: string | null
          type: string
        }[]
      }
      link_inbound_email: {
        Args: {
          p_account_id?: string
          p_email_id: string
          p_transaction_id: string
        }
        Returns: string
      }
      unlink_inbound_email: { Args: { p_email_id: string }; Returns: undefined }
      is_usable_category: {
        Args: { p_category_id: string }
        Returns: boolean
      }
      link_credit_cards: {
        Args: { p_primary: string; p_secondary: string }
        Returns: undefined
      }
      my_data_version: { Args: never; Returns: string }
      my_ingestion_address: { Args: never; Returns: string }
      owns_transaction: {
        Args: { p_transaction_id: string }
        Returns: boolean
      }
      rebuild_transfer_items: {
        Args: { p_clean_amount: number; p_tx_id: string }
        Returns: undefined
      }
      record_card_statement: { Args: { p: Json }; Returns: string }
      save_transaction: { Args: { p_tx: Json }; Returns: string }
      set_account_available: {
        Args: { p_account_id: string; p_available: number }
        Returns: string
      }
      set_account_balance: {
        Args: { p_account_id: string; p_target: number }
        Returns: string
      }
      set_card_balances: {
        Args: {
          p_available: number
          p_card_id: string
          p_debt_secondary?: number
          p_usd_rate?: number
        }
        Returns: undefined
      }
      spending_by_day: {
        Args: { p_from: string; p_to: string }
        Returns: {
          category_id: string
          category_key: string | null
          category_name: string
          currency: string
          day: string
          source: string
          total: number
        }[]
      }
      statement_apply: {
        Args: { p_decisions?: Json; p_statement: Json }
        Returns: Json
      }
      statement_line_client_id: {
        Args: {
          p_account: string
          p_amount: number
          p_date: string
          p_direction: string
          p_index: number
          p_reference: string
          p_user: string
        }
        Returns: string
      }
      statement_preview: {
        Args: { p_statement: Json }
        Returns: Json
      }
      statement_resolve_account: {
        Args: {
          p_bank_id: string
          p_currency: string
          p_last4: string
          p_req_account: string
        }
        Returns: {
          currency: string
          id: string
          last_4_digits: string
          name: string
          type: string
        }[]
      }
      month_savings: {
        Args: { p_month?: string }
        Returns: {
          converted: boolean
          currency: string
          goal: number
          income: number | null
          month: string
          saved: number | null
          spent: number | null
        }[]
      }
      // Scheduled movements (20261215100000_scheduled_transactions.sql; parts in
      // 20261215200000_scheduled_split.sql).
      confirm_occurrence: {
        Args: { p_amount?: number; p_items?: Json; p_occurrence: string }
        Returns: string
      }
      end_schedule: { Args: { p_ended: boolean; p_id: string }; Returns: undefined }
      pause_schedule: { Args: { p_id: string; p_paused: boolean }; Returns: undefined }
      purge_resolved_inbound_emails: { Args: { p_keep?: unknown }; Returns: number }
      save_schedule: { Args: { p_rule: Json }; Returns: string }
      schedule_next_dates: {
        Args: { p_count?: number; p_rule: Json }
        Returns: string[]
      }
      skip_occurrence: {
        Args: { p_date: string; p_schedule: string }
        Returns: string
      }
      undo_occurrence: { Args: { p_occurrence: string }; Returns: undefined }
      unskip_occurrence: {
        Args: { p_date: string; p_schedule: string }
        Returns: undefined
      }
      upcoming_scheduled: {
        Args: { p_from: string; p_to: string }
        Returns: {
          account_id: string
          amount: number
          category_id: string | null
          currency: Database["public"]["Enums"]["currency_code"]
          description: string | null
          due_date: string
          items: Json
          mode: string
          occurrence_id: string | null
          reason_code: string | null
          reason_params: Json | null
          schedule_id: string
          status: string
          transaction_id: string | null
          transfer_to_account_id: string | null
          type: Database["public"]["Enums"]["transaction_type"]
        }[]
      }
      refresh_card_unlocks: { Args: Record<PropertyKey, never>; Returns: Json }
      today_rd: { Args: Record<PropertyKey, never>; Returns: string }
      transfer_tax_rule: {
        Args: { p_date: string; p_kind: string }
        Returns: {
          rate: number
          rule_id: string
        }[]
      }
    }
    Enums: {
      account_type:
        | "checking"
        | "savings"
        | "credit_card"
        | "investment"
        | "cash"
      currency_code: "DOP" | "USD"
      custom_pattern:
        | "solid"
        | "waves"
        | "geometric"
        | "mesh"
        | "lines"
        | "dots"
        | "curve"
      custom_text_theme: "light" | "dark"
      payment_method:
        | "cash"
        | "card"
        | "transfer"
        | "mobile_pay"
        | "check"
        | "direct_debit"
        | "other"
      tax_type: "ITBIS" | "PROPINA" | "NONE"
      transaction_status:
        | "pending"
        | "pending_match"
        | "posted"
        | "completed"
        | "reconciled"
      transaction_type: "income" | "expense" | "transfer" | "payment"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      account_type: [
        "checking",
        "savings",
        "credit_card",
        "investment",
        "cash",
      ],
      currency_code: ["DOP", "USD"],
      custom_pattern: [
        "solid",
        "waves",
        "geometric",
        "mesh",
        "lines",
        "dots",
        "curve",
      ],
      custom_text_theme: ["light", "dark"],
      payment_method: [
        "cash",
        "card",
        "transfer",
        "mobile_pay",
        "check",
        "direct_debit",
        "other",
      ],
      tax_type: ["ITBIS", "PROPINA", "NONE"],
      transaction_status: [
        "pending",
        "pending_match",
        "posted",
        "completed",
        "reconciled",
      ],
      transaction_type: ["income", "expense", "transfer", "payment"],
    },
  },
} as const
