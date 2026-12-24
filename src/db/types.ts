export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  app: {
    Tables: {
      audit_log: {
        Row: {
          action: string;
          actor_id: string | null;
          actor_type: Database["app"]["Enums"]["actor_type"];
          created_at: string;
          details: NonNullable<Json>;
          id: string;
          shop_id: string;
          target_id: string | null;
          target_type: string | null;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          actor_id?: string | null;
          actor_type: Database["app"]["Enums"]["actor_type"];
          created_at?: string;
          details?: NonNullable<Json>;
          id?: string;
          shop_id: string;
          target_id?: string | null;
          target_type?: string | null;
        };
        Update: {
          action?: string;
          actor_id?: string | null;
          actor_type?: Database["app"]["Enums"]["actor_type"];
          created_at?: string;
          details?: NonNullable<Json>;
          id?: string;
          shop_id?: string;
          target_id?: string | null;
          target_type?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "audit_log_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      barber_services: {
        Row: {
          barber_id: string;
          created_at: string;
          duration_minutes: number | null;
          id: string;
          price_pence: number | null;
          service_id: string;
          shop_id: string;
        };
        ComputedFields: never;
        Insert: {
          barber_id: string;
          created_at?: string;
          duration_minutes?: number | null;
          id?: string;
          price_pence?: number | null;
          service_id: string;
          shop_id: string;
        };
        Update: {
          barber_id?: string;
          created_at?: string;
          duration_minutes?: number | null;
          id?: string;
          price_pence?: number | null;
          service_id?: string;
          shop_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "barber_services_shop_id_barber_id_fkey";
            columns: ["shop_id", "barber_id"];
            isOneToOne: false;
            referencedRelation: "barbers";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "barber_services_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "barber_services_shop_id_service_id_fkey";
            columns: ["shop_id", "service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["shop_id", "id"];
          },
        ];
      };
      barbers: {
        Row: {
          active: boolean;
          created_at: string;
          display_name: string;
          id: string;
          shop_id: string;
          sort_order: number;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          active?: boolean;
          created_at?: string;
          display_name: string;
          id?: string;
          shop_id: string;
          sort_order?: number;
          updated_at?: string;
        };
        Update: {
          active?: boolean;
          created_at?: string;
          display_name?: string;
          id?: string;
          shop_id?: string;
          sort_order?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "barbers_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      booking_links: {
        Row: {
          booking_id: string;
          by_email: boolean;
          created_at: string;
          expires_at: string;
          id: string;
          shop_id: string;
          token_hash: string;
        };
        ComputedFields: never;
        Insert: {
          booking_id: string;
          by_email?: boolean;
          created_at?: string;
          expires_at: string;
          id?: string;
          shop_id: string;
          token_hash: string;
        };
        Update: {
          booking_id?: string;
          by_email?: boolean;
          created_at?: string;
          expires_at?: string;
          id?: string;
          shop_id?: string;
          token_hash?: string;
        };
        Relationships: [
          {
            foreignKeyName: "booking_links_shop_id_booking_id_fkey";
            columns: ["shop_id", "booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "booking_links_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      booking_proposals: {
        Row: {
          action: Database["app"]["Enums"]["proposal_action"];
          booking_id: string | null;
          conversation_id: string;
          created_at: string;
          details: NonNullable<Json>;
          expires_at: string;
          id: string;
          shop_id: string;
          shown_at: string | null;
          used_at: string | null;
        };
        ComputedFields: never;
        Insert: {
          action: Database["app"]["Enums"]["proposal_action"];
          booking_id?: string | null;
          conversation_id: string;
          created_at?: string;
          details: NonNullable<Json>;
          expires_at: string;
          id?: string;
          shop_id: string;
          shown_at?: string | null;
          used_at?: string | null;
        };
        Update: {
          action?: Database["app"]["Enums"]["proposal_action"];
          booking_id?: string | null;
          conversation_id?: string;
          created_at?: string;
          details?: NonNullable<Json>;
          expires_at?: string;
          id?: string;
          shop_id?: string;
          shown_at?: string | null;
          used_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "booking_proposals_shop_id_booking_id_fkey";
            columns: ["shop_id", "booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "booking_proposals_shop_id_conversation_id_fkey";
            columns: ["shop_id", "conversation_id"];
            isOneToOne: false;
            referencedRelation: "conversations";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "booking_proposals_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      bookings: {
        Row: {
          barber_id: string;
          cancelled_at: string | null;
          cancelled_by: Database["app"]["Enums"]["actor_type"] | null;
          client_id: string | null;
          conversation_id: string | null;
          created_at: string;
          credited_to: Database["app"]["Enums"]["booking_credit"] | null;
          ends_at: string;
          finished_at: string | null;
          id: string;
          marketing_requested: boolean;
          name_on_booking: string;
          price_pence: number;
          request_key: string | null;
          service_id: string;
          shop_id: string;
          slot_offer_id: string | null;
          source: Database["app"]["Enums"]["booking_source"];
          starts_at: string;
          status: Database["app"]["Enums"]["booking_status"];
          updated_at: string;
          winback_message_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          barber_id: string;
          cancelled_at?: string | null;
          cancelled_by?: Database["app"]["Enums"]["actor_type"] | null;
          client_id?: string | null;
          conversation_id?: string | null;
          created_at?: string;
          credited_to?: Database["app"]["Enums"]["booking_credit"] | null;
          ends_at: string;
          finished_at?: string | null;
          id?: string;
          marketing_requested?: boolean;
          name_on_booking: string;
          price_pence: number;
          request_key?: string | null;
          service_id: string;
          shop_id: string;
          slot_offer_id?: string | null;
          source: Database["app"]["Enums"]["booking_source"];
          starts_at: string;
          status?: Database["app"]["Enums"]["booking_status"];
          updated_at?: string;
          winback_message_id?: string | null;
        };
        Update: {
          barber_id?: string;
          cancelled_at?: string | null;
          cancelled_by?: Database["app"]["Enums"]["actor_type"] | null;
          client_id?: string | null;
          conversation_id?: string | null;
          created_at?: string;
          credited_to?: Database["app"]["Enums"]["booking_credit"] | null;
          ends_at?: string;
          finished_at?: string | null;
          id?: string;
          marketing_requested?: boolean;
          name_on_booking?: string;
          price_pence?: number;
          request_key?: string | null;
          service_id?: string;
          shop_id?: string;
          slot_offer_id?: string | null;
          source?: Database["app"]["Enums"]["booking_source"];
          starts_at?: string;
          status?: Database["app"]["Enums"]["booking_status"];
          updated_at?: string;
          winback_message_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "bookings_shop_id_barber_id_fkey";
            columns: ["shop_id", "barber_id"];
            isOneToOne: false;
            referencedRelation: "barbers";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "bookings_shop_id_client_id_fkey";
            columns: ["shop_id", "client_id"];
            isOneToOne: false;
            referencedRelation: "clients";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "bookings_shop_id_conversation_id_fkey";
            columns: ["shop_id", "conversation_id"];
            isOneToOne: false;
            referencedRelation: "conversations";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "bookings_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_shop_id_service_id_fkey";
            columns: ["shop_id", "service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "bookings_shop_id_slot_offer_id_fkey";
            columns: ["shop_id", "slot_offer_id"];
            isOneToOne: false;
            referencedRelation: "slot_offers";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "bookings_shop_id_winback_message_id_fkey";
            columns: ["shop_id", "winback_message_id"];
            isOneToOne: false;
            referencedRelation: "winback_messages";
            referencedColumns: ["shop_id", "id"];
          },
        ];
      };
      busy_periods: {
        Row: {
          barber_id: string;
          booking_id: string | null;
          created_at: string;
          during: unknown;
          id: string;
          kind: Database["app"]["Enums"]["busy_kind"];
          shop_id: string;
          slot_offer_id: string | null;
          time_off_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          barber_id: string;
          booking_id?: string | null;
          created_at?: string;
          during: unknown;
          id?: string;
          kind: Database["app"]["Enums"]["busy_kind"];
          shop_id: string;
          slot_offer_id?: string | null;
          time_off_id?: string | null;
        };
        Update: {
          barber_id?: string;
          booking_id?: string | null;
          created_at?: string;
          during?: unknown;
          id?: string;
          kind?: Database["app"]["Enums"]["busy_kind"];
          shop_id?: string;
          slot_offer_id?: string | null;
          time_off_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "busy_periods_shop_id_barber_id_fkey";
            columns: ["shop_id", "barber_id"];
            isOneToOne: false;
            referencedRelation: "barbers";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "busy_periods_shop_id_booking_id_fkey";
            columns: ["shop_id", "booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "busy_periods_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "busy_periods_shop_id_slot_offer_id_fkey";
            columns: ["shop_id", "slot_offer_id"];
            isOneToOne: false;
            referencedRelation: "slot_offers";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "busy_periods_shop_id_time_off_id_fkey";
            columns: ["shop_id", "time_off_id"];
            isOneToOne: false;
            referencedRelation: "time_off";
            referencedColumns: ["shop_id", "id"];
          },
        ];
      };
      client_channels: {
        Row: {
          address: string;
          channel: Database["app"]["Enums"]["delivery_channel"];
          client_id: string;
          created_at: string;
          id: string;
          provider_user_id: string | null;
          shop_id: string;
          verified_at: string;
        };
        ComputedFields: never;
        Insert: {
          address: string;
          channel: Database["app"]["Enums"]["delivery_channel"];
          client_id: string;
          created_at?: string;
          id?: string;
          provider_user_id?: string | null;
          shop_id: string;
          verified_at: string;
        };
        Update: {
          address?: string;
          channel?: Database["app"]["Enums"]["delivery_channel"];
          client_id?: string;
          created_at?: string;
          id?: string;
          provider_user_id?: string | null;
          shop_id?: string;
          verified_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "client_channels_shop_id_client_id_fkey";
            columns: ["shop_id", "client_id"];
            isOneToOne: false;
            referencedRelation: "clients";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "client_channels_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      clients: {
        Row: {
          anonymised_at: string | null;
          created_at: string;
          email: string | null;
          id: string;
          name: string;
          shop_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          anonymised_at?: string | null;
          created_at?: string;
          email?: string | null;
          id?: string;
          name: string;
          shop_id: string;
          updated_at?: string;
        };
        Update: {
          anonymised_at?: string | null;
          created_at?: string;
          email?: string | null;
          id?: string;
          name?: string;
          shop_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "clients_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      consent_records: {
        Row: {
          client_id: string;
          created_at: string;
          granted: boolean;
          id: string;
          position: number;
          purpose: Database["app"]["Enums"]["consent_purpose"];
          shop_id: string;
          source: string;
          wording: string;
        };
        ComputedFields: never;
        Insert: {
          client_id: string;
          created_at?: string;
          granted: boolean;
          id?: string;
          position?: never;
          purpose: Database["app"]["Enums"]["consent_purpose"];
          shop_id: string;
          source: string;
          wording: string;
        };
        Update: {
          client_id?: string;
          created_at?: string;
          granted?: boolean;
          id?: string;
          position?: never;
          purpose?: Database["app"]["Enums"]["consent_purpose"];
          shop_id?: string;
          source?: string;
          wording?: string;
        };
        Relationships: [
          {
            foreignKeyName: "consent_records_shop_id_client_id_fkey";
            columns: ["shop_id", "client_id"];
            isOneToOne: false;
            referencedRelation: "clients";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "consent_records_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      conversations: {
        Row: {
          ai_paused: boolean;
          answer_due_at: string | null;
          answer_tries: number;
          answered_to: number;
          channel: Database["app"]["Enums"]["channel"];
          client_id: string | null;
          created_at: string;
          handover_at: string | null;
          handover_reason: string | null;
          id: string;
          last_client_at: string | null;
          last_message_at: string;
          last_stop_at: string | null;
          session_token_hash: string;
          shop_id: string;
          stopped_at: string | null;
          turn_id: string | null;
          turn_until: string | null;
          verified_until: string | null;
          whatsapp_to: string | null;
          whatsapp_user: string | null;
        };
        ComputedFields: never;
        Insert: {
          ai_paused?: boolean;
          answer_due_at?: string | null;
          answer_tries?: number;
          answered_to?: number;
          channel?: Database["app"]["Enums"]["channel"];
          client_id?: string | null;
          created_at?: string;
          handover_at?: string | null;
          handover_reason?: string | null;
          id?: string;
          last_client_at?: string | null;
          last_message_at?: string;
          last_stop_at?: string | null;
          session_token_hash: string;
          shop_id: string;
          stopped_at?: string | null;
          turn_id?: string | null;
          turn_until?: string | null;
          verified_until?: string | null;
          whatsapp_to?: string | null;
          whatsapp_user?: string | null;
        };
        Update: {
          ai_paused?: boolean;
          answer_due_at?: string | null;
          answer_tries?: number;
          answered_to?: number;
          channel?: Database["app"]["Enums"]["channel"];
          client_id?: string | null;
          created_at?: string;
          handover_at?: string | null;
          handover_reason?: string | null;
          id?: string;
          last_client_at?: string | null;
          last_message_at?: string;
          last_stop_at?: string | null;
          session_token_hash?: string;
          shop_id?: string;
          stopped_at?: string | null;
          turn_id?: string | null;
          turn_until?: string | null;
          verified_until?: string | null;
          whatsapp_to?: string | null;
          whatsapp_user?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "conversations_shop_id_client_id_fkey";
            columns: ["shop_id", "client_id"];
            isOneToOne: false;
            referencedRelation: "clients";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "conversations_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      freed_slots: {
        Row: {
          barber_id: string;
          booking_id: string;
          created_at: string;
          done_at: string | null;
          ends_at: string;
          id: string;
          shop_id: string;
          starts_at: string;
        };
        ComputedFields: never;
        Insert: {
          barber_id: string;
          booking_id: string;
          created_at?: string;
          done_at?: string | null;
          ends_at: string;
          id?: string;
          shop_id: string;
          starts_at: string;
        };
        Update: {
          barber_id?: string;
          booking_id?: string;
          created_at?: string;
          done_at?: string | null;
          ends_at?: string;
          id?: string;
          shop_id?: string;
          starts_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "freed_slots_shop_id_barber_id_fkey";
            columns: ["shop_id", "barber_id"];
            isOneToOne: false;
            referencedRelation: "barbers";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "freed_slots_shop_id_booking_id_fkey";
            columns: ["shop_id", "booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "freed_slots_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      marketing_suppressions: {
        Row: {
          created_at: string;
          email_hash: string;
          id: string;
          shop_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          email_hash: string;
          id?: string;
          shop_id: string;
        };
        Update: {
          created_at?: string;
          email_hash?: string;
          id?: string;
          shop_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "marketing_suppressions_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      messages: {
        Row: {
          author: Database["app"]["Enums"]["message_author"];
          content: string;
          conversation_id: string;
          created_at: string;
          id: string;
          position: number;
          shop_id: string;
          staff_user_id: string | null;
          tool_data: Json | null;
        };
        ComputedFields: never;
        Insert: {
          author: Database["app"]["Enums"]["message_author"];
          content?: string;
          conversation_id: string;
          created_at?: string;
          id?: string;
          position?: never;
          shop_id: string;
          staff_user_id?: string | null;
          tool_data?: Json | null;
        };
        Update: {
          author?: Database["app"]["Enums"]["message_author"];
          content?: string;
          conversation_id?: string;
          created_at?: string;
          id?: string;
          position?: never;
          shop_id?: string;
          staff_user_id?: string | null;
          tool_data?: Json | null;
        };
        Relationships: [
          {
            foreignKeyName: "messages_shop_id_conversation_id_fkey";
            columns: ["shop_id", "conversation_id"];
            isOneToOne: false;
            referencedRelation: "conversations";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "messages_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      outbound_messages: {
        Row: {
          attempts: number;
          body: string;
          booking_id: string | null;
          channel: Database["app"]["Enums"]["delivery_channel"];
          client_id: string | null;
          created_at: string;
          dedupe_key: string;
          failure: string | null;
          id: string;
          kind: string;
          message_id: string | null;
          provider_message_id: string | null;
          send_after: string;
          sent_at: string | null;
          shop_id: string;
          slot_offer_id: string | null;
          status: Database["app"]["Enums"]["delivery_status"];
          subject: string;
          to_address: string;
          waitlist_entry_id: string | null;
          winback_message_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          attempts?: number;
          body?: string;
          booking_id?: string | null;
          channel?: Database["app"]["Enums"]["delivery_channel"];
          client_id?: string | null;
          created_at?: string;
          dedupe_key: string;
          failure?: string | null;
          id?: string;
          kind: string;
          message_id?: string | null;
          provider_message_id?: string | null;
          send_after?: string;
          sent_at?: string | null;
          shop_id: string;
          slot_offer_id?: string | null;
          status?: Database["app"]["Enums"]["delivery_status"];
          subject?: string;
          to_address: string;
          waitlist_entry_id?: string | null;
          winback_message_id?: string | null;
        };
        Update: {
          attempts?: number;
          body?: string;
          booking_id?: string | null;
          channel?: Database["app"]["Enums"]["delivery_channel"];
          client_id?: string | null;
          created_at?: string;
          dedupe_key?: string;
          failure?: string | null;
          id?: string;
          kind?: string;
          message_id?: string | null;
          provider_message_id?: string | null;
          send_after?: string;
          sent_at?: string | null;
          shop_id?: string;
          slot_offer_id?: string | null;
          status?: Database["app"]["Enums"]["delivery_status"];
          subject?: string;
          to_address?: string;
          waitlist_entry_id?: string | null;
          winback_message_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "outbound_messages_shop_id_booking_id_fkey";
            columns: ["shop_id", "booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "outbound_messages_shop_id_client_id_fkey";
            columns: ["shop_id", "client_id"];
            isOneToOne: false;
            referencedRelation: "clients";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "outbound_messages_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "outbound_messages_shop_id_message_id_fkey";
            columns: ["shop_id", "message_id"];
            isOneToOne: false;
            referencedRelation: "messages";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "outbound_messages_shop_id_slot_offer_id_fkey";
            columns: ["shop_id", "slot_offer_id"];
            isOneToOne: false;
            referencedRelation: "slot_offers";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "outbound_messages_shop_id_waitlist_entry_id_fkey";
            columns: ["shop_id", "waitlist_entry_id"];
            isOneToOne: false;
            referencedRelation: "waitlist_entries";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "outbound_messages_shop_id_winback_message_id_fkey";
            columns: ["shop_id", "winback_message_id"];
            isOneToOne: false;
            referencedRelation: "winback_messages";
            referencedColumns: ["shop_id", "id"];
          },
        ];
      };
      rate_limits: {
        Row: {
          count: number;
          key_hash: string;
          shop_id: string;
          window_start: string;
        };
        ComputedFields: never;
        Insert: {
          count?: number;
          key_hash: string;
          shop_id: string;
          window_start: string;
        };
        Update: {
          count?: number;
          key_hash?: string;
          shop_id?: string;
          window_start?: string;
        };
        Relationships: [
          {
            foreignKeyName: "rate_limits_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      services: {
        Row: {
          active: boolean;
          created_at: string;
          description: string;
          duration_minutes: number;
          id: string;
          name: string;
          price_pence: number;
          shop_id: string;
          sort_order: number;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          active?: boolean;
          created_at?: string;
          description?: string;
          duration_minutes: number;
          id?: string;
          name: string;
          price_pence: number;
          shop_id: string;
          sort_order?: number;
          updated_at?: string;
        };
        Update: {
          active?: boolean;
          created_at?: string;
          description?: string;
          duration_minutes?: number;
          id?: string;
          name?: string;
          price_pence?: number;
          shop_id?: string;
          sort_order?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "services_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      shop_members: {
        Row: {
          barber_id: string | null;
          created_at: string;
          id: string;
          role: Database["app"]["Enums"]["member_role"];
          shop_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          barber_id?: string | null;
          created_at?: string;
          id?: string;
          role: Database["app"]["Enums"]["member_role"];
          shop_id: string;
          user_id: string;
        };
        Update: {
          barber_id?: string | null;
          created_at?: string;
          id?: string;
          role?: Database["app"]["Enums"]["member_role"];
          shop_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "shop_members_shop_id_barber_id_fkey";
            columns: ["shop_id", "barber_id"];
            isOneToOne: true;
            referencedRelation: "barbers";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "shop_members_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      shops: {
        Row: {
          address: string;
          ai_cap_pence: number;
          booking_notice_minutes: number;
          booking_window_days: number;
          cancel_cutoff_minutes: number;
          chat_retention_days: number;
          created_at: string;
          id: string;
          name: string;
          offer_minutes: number;
          overdue_multiplier: number;
          slug: string;
          timezone: string;
          updated_at: string;
          whatsapp_cap_pence: number;
        };
        ComputedFields: never;
        Insert: {
          address?: string;
          ai_cap_pence?: number;
          booking_notice_minutes?: number;
          booking_window_days?: number;
          cancel_cutoff_minutes?: number;
          chat_retention_days?: number;
          created_at?: string;
          id?: string;
          name: string;
          offer_minutes?: number;
          overdue_multiplier?: number;
          slug: string;
          timezone?: string;
          updated_at?: string;
          whatsapp_cap_pence?: number;
        };
        Update: {
          address?: string;
          ai_cap_pence?: number;
          booking_notice_minutes?: number;
          booking_window_days?: number;
          cancel_cutoff_minutes?: number;
          chat_retention_days?: number;
          created_at?: string;
          id?: string;
          name?: string;
          offer_minutes?: number;
          overdue_multiplier?: number;
          slug?: string;
          timezone?: string;
          updated_at?: string;
          whatsapp_cap_pence?: number;
        };
        Relationships: [];
      };
      slot_offers: {
        Row: {
          barber_id: string;
          created_at: string;
          ends_at: string;
          expires_at: string;
          freed_by_booking_id: string | null;
          freed_slot_id: string | null;
          id: string;
          price_pence: number;
          round: number;
          shop_id: string;
          starts_at: string;
          status: Database["app"]["Enums"]["offer_status"];
          token_hash: string;
          waitlist_entry_id: string;
        };
        ComputedFields: never;
        Insert: {
          barber_id: string;
          created_at?: string;
          ends_at: string;
          expires_at: string;
          freed_by_booking_id?: string | null;
          freed_slot_id?: string | null;
          id?: string;
          price_pence: number;
          round?: number;
          shop_id: string;
          starts_at: string;
          status?: Database["app"]["Enums"]["offer_status"];
          token_hash: string;
          waitlist_entry_id: string;
        };
        Update: {
          barber_id?: string;
          created_at?: string;
          ends_at?: string;
          expires_at?: string;
          freed_by_booking_id?: string | null;
          freed_slot_id?: string | null;
          id?: string;
          price_pence?: number;
          round?: number;
          shop_id?: string;
          starts_at?: string;
          status?: Database["app"]["Enums"]["offer_status"];
          token_hash?: string;
          waitlist_entry_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "slot_offers_shop_id_barber_id_fkey";
            columns: ["shop_id", "barber_id"];
            isOneToOne: false;
            referencedRelation: "barbers";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "slot_offers_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "slot_offers_shop_id_freed_by_booking_id_fkey";
            columns: ["shop_id", "freed_by_booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "slot_offers_shop_id_freed_slot_id_fkey";
            columns: ["shop_id", "freed_slot_id"];
            isOneToOne: false;
            referencedRelation: "freed_slots";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "slot_offers_shop_id_waitlist_entry_id_fkey";
            columns: ["shop_id", "waitlist_entry_id"];
            isOneToOne: false;
            referencedRelation: "waitlist_entries";
            referencedColumns: ["shop_id", "id"];
          },
        ];
      };
      time_off: {
        Row: {
          barber_id: string;
          created_at: string;
          ends_at: string;
          group_id: string | null;
          id: string;
          reason: string;
          shop_id: string;
          starts_at: string;
        };
        ComputedFields: never;
        Insert: {
          barber_id: string;
          created_at?: string;
          ends_at: string;
          group_id?: string | null;
          id?: string;
          reason?: string;
          shop_id: string;
          starts_at: string;
        };
        Update: {
          barber_id?: string;
          created_at?: string;
          ends_at?: string;
          group_id?: string | null;
          id?: string;
          reason?: string;
          shop_id?: string;
          starts_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "time_off_shop_id_barber_id_fkey";
            columns: ["shop_id", "barber_id"];
            isOneToOne: false;
            referencedRelation: "barbers";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "time_off_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      usage_records: {
        Row: {
          conversation_id: string | null;
          cost_micros: number;
          created_at: string;
          currency: string;
          id: string;
          is_reservation: boolean;
          kind: Database["app"]["Enums"]["usage_kind"];
          model: string | null;
          outbound_message_id: string | null;
          shop_id: string;
          units: NonNullable<Json>;
        };
        ComputedFields: never;
        Insert: {
          conversation_id?: string | null;
          cost_micros: number;
          created_at?: string;
          currency: string;
          id?: string;
          is_reservation?: boolean;
          kind: Database["app"]["Enums"]["usage_kind"];
          model?: string | null;
          outbound_message_id?: string | null;
          shop_id: string;
          units?: NonNullable<Json>;
        };
        Update: {
          conversation_id?: string | null;
          cost_micros?: number;
          created_at?: string;
          currency?: string;
          id?: string;
          is_reservation?: boolean;
          kind?: Database["app"]["Enums"]["usage_kind"];
          model?: string | null;
          outbound_message_id?: string | null;
          shop_id?: string;
          units?: NonNullable<Json>;
        };
        Relationships: [
          {
            foreignKeyName: "usage_records_shop_id_conversation_id_fkey";
            columns: ["shop_id", "conversation_id"];
            isOneToOne: false;
            referencedRelation: "conversations";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "usage_records_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "usage_records_shop_id_outbound_message_id_fkey";
            columns: ["shop_id", "outbound_message_id"];
            isOneToOne: false;
            referencedRelation: "outbound_messages";
            referencedColumns: ["shop_id", "id"];
          },
        ];
      };
      verification_codes: {
        Row: {
          attempts: number;
          client_id: string;
          code_hash: string;
          conversation_id: string;
          created_at: string;
          expires_at: string;
          id: string;
          shop_id: string;
          used_at: string | null;
        };
        ComputedFields: never;
        Insert: {
          attempts?: number;
          client_id: string;
          code_hash: string;
          conversation_id: string;
          created_at?: string;
          expires_at: string;
          id?: string;
          shop_id: string;
          used_at?: string | null;
        };
        Update: {
          attempts?: number;
          client_id?: string;
          code_hash?: string;
          conversation_id?: string;
          created_at?: string;
          expires_at?: string;
          id?: string;
          shop_id?: string;
          used_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "verification_codes_shop_id_client_id_fkey";
            columns: ["shop_id", "client_id"];
            isOneToOne: false;
            referencedRelation: "clients";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "verification_codes_shop_id_conversation_id_fkey";
            columns: ["shop_id", "conversation_id"];
            isOneToOne: false;
            referencedRelation: "conversations";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "verification_codes_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      waitlist_entries: {
        Row: {
          barber_id: string | null;
          client_id: string;
          created_at: string;
          earliest_time: string;
          from_date: string;
          id: string;
          latest_time: string;
          name: string | null;
          service_id: string;
          shop_id: string;
          status: Database["app"]["Enums"]["waitlist_status"];
          to_date: string;
          token_hash: string | null;
          weekdays: number[];
        };
        ComputedFields: never;
        Insert: {
          barber_id?: string | null;
          client_id: string;
          created_at?: string;
          earliest_time: string;
          from_date: string;
          id?: string;
          latest_time: string;
          name?: string | null;
          service_id: string;
          shop_id: string;
          status?: Database["app"]["Enums"]["waitlist_status"];
          to_date: string;
          token_hash?: string | null;
          weekdays: number[];
        };
        Update: {
          barber_id?: string | null;
          client_id?: string;
          created_at?: string;
          earliest_time?: string;
          from_date?: string;
          id?: string;
          latest_time?: string;
          name?: string | null;
          service_id?: string;
          shop_id?: string;
          status?: Database["app"]["Enums"]["waitlist_status"];
          to_date?: string;
          token_hash?: string | null;
          weekdays?: number[];
        };
        Relationships: [
          {
            foreignKeyName: "waitlist_entries_shop_id_barber_id_fkey";
            columns: ["shop_id", "barber_id"];
            isOneToOne: false;
            referencedRelation: "barbers";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "waitlist_entries_shop_id_client_id_fkey";
            columns: ["shop_id", "client_id"];
            isOneToOne: false;
            referencedRelation: "clients";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "waitlist_entries_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "waitlist_entries_shop_id_service_id_fkey";
            columns: ["shop_id", "service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["shop_id", "id"];
          },
        ];
      };
      webhook_events: {
        Row: {
          event_id: string;
          id: string;
          processed_at: string | null;
          provider: string;
          received_at: string;
          shop_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          event_id: string;
          id?: string;
          processed_at?: string | null;
          provider: string;
          received_at?: string;
          shop_id?: string | null;
        };
        Update: {
          event_id?: string;
          id?: string;
          processed_at?: string | null;
          provider?: string;
          received_at?: string;
          shop_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "webhook_events_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      whatsapp_numbers: {
        Row: {
          created_at: string;
          display_number: string;
          id: string;
          phone_number_id: string;
          shop_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          display_number: string;
          id?: string;
          phone_number_id: string;
          shop_id: string;
        };
        Update: {
          created_at?: string;
          display_number?: string;
          id?: string;
          phone_number_id?: string;
          shop_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "whatsapp_numbers_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: true;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      winback_messages: {
        Row: {
          approved_at: string | null;
          approved_by: string | null;
          client_id: string;
          created_at: string;
          dismissed_at: string | null;
          draft: string;
          final_text: string | null;
          id: string;
          link_token_hash: string | null;
          quiet_until: string | null;
          sent_at: string | null;
          shop_id: string;
          status: Database["app"]["Enums"]["winback_status"];
          unsubscribe_hash: string | null;
          written_by: string;
        };
        ComputedFields: never;
        Insert: {
          approved_at?: string | null;
          approved_by?: string | null;
          client_id: string;
          created_at?: string;
          dismissed_at?: string | null;
          draft: string;
          final_text?: string | null;
          id?: string;
          link_token_hash?: string | null;
          quiet_until?: string | null;
          sent_at?: string | null;
          shop_id: string;
          status?: Database["app"]["Enums"]["winback_status"];
          unsubscribe_hash?: string | null;
          written_by?: string;
        };
        Update: {
          approved_at?: string | null;
          approved_by?: string | null;
          client_id?: string;
          created_at?: string;
          dismissed_at?: string | null;
          draft?: string;
          final_text?: string | null;
          id?: string;
          link_token_hash?: string | null;
          quiet_until?: string | null;
          sent_at?: string | null;
          shop_id?: string;
          status?: Database["app"]["Enums"]["winback_status"];
          unsubscribe_hash?: string | null;
          written_by?: string;
        };
        Relationships: [
          {
            foreignKeyName: "winback_messages_shop_id_client_id_fkey";
            columns: ["shop_id", "client_id"];
            isOneToOne: false;
            referencedRelation: "clients";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "winback_messages_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
      working_hours: {
        Row: {
          barber_id: string;
          created_at: string;
          end_time: string;
          id: string;
          kind: Database["app"]["Enums"]["hours_kind"];
          shop_id: string;
          start_time: string;
          weekday: number;
        };
        ComputedFields: never;
        Insert: {
          barber_id: string;
          created_at?: string;
          end_time: string;
          id?: string;
          kind: Database["app"]["Enums"]["hours_kind"];
          shop_id: string;
          start_time: string;
          weekday: number;
        };
        Update: {
          barber_id?: string;
          created_at?: string;
          end_time?: string;
          id?: string;
          kind?: Database["app"]["Enums"]["hours_kind"];
          shop_id?: string;
          start_time?: string;
          weekday?: number;
        };
        Relationships: [
          {
            foreignKeyName: "working_hours_shop_id_barber_id_fkey";
            columns: ["shop_id", "barber_id"];
            isOneToOne: false;
            referencedRelation: "barbers";
            referencedColumns: ["shop_id", "id"];
          },
          {
            foreignKeyName: "working_hours_shop_id_fkey";
            columns: ["shop_id"];
            isOneToOne: false;
            referencedRelation: "shops";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      add_barber_login: {
        Args: { barber: string; login: string };
        Returns: boolean;
      };
      all_shop_ids: { Args: Record<PropertyKey, never>; Returns: string[] };
      apply_client_change: {
        Args: {
          at_time: string;
          booking: string;
          new_end: string;
          new_pence: number;
          new_start: string;
          to_barber: string;
        };
        Returns: string;
      };
      barber_logins: {
        Args: Record<PropertyKey, never>;
        Returns: {
          accepted: boolean;
          barber_id: string;
          email: string;
        }[];
      };
      can_manage_barber: { Args: { barber: string }; Returns: boolean };
      client_address: {
        Args: { who: string };
        Returns: Record<string, unknown>;
      };
      client_change_booking: {
        Args: {
          at_time: string;
          booking: string;
          chat: string;
          new_end?: string;
          new_pence?: number;
          new_start?: string;
          to_barber?: string;
        };
        Returns: string;
      };
      client_conversation_ids: { Args: { who: string }; Returns: string[] };
      client_for_staff_booking: {
        Args: { client_email: string; client_name: string; shop: string };
        Returns: string;
      };
      current_shop_id: { Args: Record<PropertyKey, never>; Returns: string };
      delete_client_data: {
        Args: { suppression_hash: string; who: string };
        Returns: string;
      };
      link_change_booking: {
        Args: {
          at_time: string;
          link_hash: string;
          new_end?: string;
          new_pence?: number;
          new_start?: string;
          to_barber?: string;
        };
        Returns: string;
      };
      lock_barbers: { Args: { wanted: string[] }; Returns: boolean };
      member_shop_ids: { Args: Record<PropertyKey, never>; Returns: string[] };
      own_barber_ids: { Args: Record<PropertyKey, never>; Returns: string[] };
      owned_barber_shop: { Args: { barber: string }; Returns: string };
      owned_shop_ids: { Args: Record<PropertyKey, never>; Returns: string[] };
      queue_owner_email: {
        Args: {
          message_body: string;
          message_key: string;
          message_kind: string;
          message_subject: string;
        };
        Returns: string[];
      };
      remove_barber_login: { Args: { barber: string }; Returns: string };
      shop_id_for_booking_link: {
        Args: { wanted_hash: string };
        Returns: string;
      };
      shop_id_for_offer: { Args: { wanted_hash: string }; Returns: string };
      shop_id_for_slug: { Args: { wanted: string }; Returns: string };
      shop_id_for_unsubscribe: {
        Args: { wanted_hash: string };
        Returns: string;
      };
      shop_id_for_waitlist_link: {
        Args: { wanted_hash: string };
        Returns: string;
      };
      shop_id_for_whatsapp_number: {
        Args: { wanted: string };
        Returns: string;
      };
      staff_move_booking: {
        Args: {
          booking: string;
          new_end: string;
          new_start: string;
          to_barber: string;
        };
        Returns: string;
      };
      staff_set_booking_status: {
        Args: {
          at_time: string;
          booking: string;
          wanted: Database["app"]["Enums"]["booking_status"];
        };
        Returns: string;
      };
      whatsapp_client: {
        Args: { at_time: string; chat: string; client_name: string };
        Returns: string;
      };
    };
    Enums: {
      actor_type: "client" | "staff" | "ai" | "system";
      booking_credit: "ai" | "waitlist" | "winback";
      booking_source: "ai" | "form" | "staff" | "walk_in" | "waitlist";
      booking_status: "confirmed" | "completed" | "no_show" | "cancelled";
      busy_kind: "booking" | "offer" | "time_off";
      channel: "web" | "whatsapp";
      consent_purpose: "marketing_email" | "marketing_whatsapp";
      delivery_channel: "email" | "whatsapp";
      delivery_status: "queued" | "sending" | "sent" | "failed" | "cancelled";
      hours_kind: "work" | "break";
      member_role: "owner" | "barber";
      message_author: "client" | "ai" | "staff" | "system";
      offer_status: "open" | "claimed" | "expired" | "declined" | "withdrawn";
      proposal_action: "book" | "move" | "cancel";
      usage_kind: "ai" | "email" | "whatsapp";
      waitlist_status: "waiting" | "fulfilled" | "left" | "expired";
      winback_status: "draft" | "approved" | "sent" | "dismissed" | "failed";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "app">];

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
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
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
  app: {
    Enums: {
      actor_type: ["client", "staff", "ai", "system"],
      booking_credit: ["ai", "waitlist", "winback"],
      booking_source: ["ai", "form", "staff", "walk_in", "waitlist"],
      booking_status: ["confirmed", "completed", "no_show", "cancelled"],
      busy_kind: ["booking", "offer", "time_off"],
      channel: ["web", "whatsapp"],
      consent_purpose: ["marketing_email", "marketing_whatsapp"],
      delivery_channel: ["email", "whatsapp"],
      delivery_status: ["queued", "sending", "sent", "failed", "cancelled"],
      hours_kind: ["work", "break"],
      member_role: ["owner", "barber"],
      message_author: ["client", "ai", "staff", "system"],
      offer_status: ["open", "claimed", "expired", "declined", "withdrawn"],
      proposal_action: ["book", "move", "cancel"],
      usage_kind: ["ai", "email", "whatsapp"],
      waitlist_status: ["waiting", "fulfilled", "left", "expired"],
      winback_status: ["draft", "approved", "sent", "dismissed", "failed"],
    },
  },
} as const;
