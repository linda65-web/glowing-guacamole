export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

type Table<Row extends Record<string, unknown>> = {
  Row: Row;
  Insert: Partial<Row>;
  Update: Partial<Row>;
  Relationships: [];
};

export type VideoRow = {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  kind: "film" | "series" | "episode";
  status: "draft" | "published" | "archived";
  category: string;
  access_tier: "free" | "subscription" | "rental";
  rental_price_cents: number | null;
  preview_duration_seconds: number | null;
  parent_video_id: string | null;
  season_number: number | null;
  episode_number: number | null;
  release_year: number | null;
  duration_seconds: number | null;
  poster_url: string | null;
  cloudflare_video_id: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
};

export type Database = {
  public: {
    Tables: {
      profiles: Table<{
        id: string;
        display_name: string | null;
        avatar_url: string | null;
        role: "viewer" | "admin";
        created_at: string;
        updated_at: string;
      }>;
      videos: Table<VideoRow>;
      subscriptions: Table<{
        id: string;
        user_id: string;
        plan_key: string;
        status:
          | "incomplete"
          | "trialing"
          | "active"
          | "past_due"
          | "canceled"
          | "unpaid";
        billing_customer_id: string | null;
        billing_subscription_id: string | null;
        current_period_start: string | null;
        current_period_end: string | null;
        cancel_at_period_end: boolean;
        created_at: string;
        updated_at: string;
      }>;
      purchases: Table<{
        id: string;
        user_id: string;
        video_id: string;
        purchase_type: "rental";
        status: "pending" | "completed" | "refunded";
        amount_minor: number;
        currency: string;
        billing_payment_id: string | null;
        purchased_at: string | null;
        expires_at: string | null;
        created_at: string;
      }>;
      saved_videos: Table<{
        user_id: string;
        video_id: string;
        created_at: string;
      }>;
      video_progress: Table<{
        user_id: string;
        video_id: string;
        position_seconds: number;
        updated_at: string;
      }>;
      video_views: Table<{
        id: string;
        video_id: string;
        viewer_id: string;
        viewed_on: string;
        viewed_at: string;
      }>;
      playback_token_limits: Table<{
        user_id: string;
        window_started_at: string;
        request_count: number;
      }>;
    };
    Views: { [_ in never]: never };
    Functions: {
      admin_dashboard_stats: {
        Args: Record<string, never>;
        Returns: Json;
      };
      consume_playback_token_limit: {
        Args: {
          p_user_id: string;
          p_limit: number;
          p_window_seconds: number;
        };
        Returns: boolean;
      };
    };
    Enums: {
      video_kind: "film" | "series" | "episode";
      video_status: "draft" | "published" | "archived";
      video_access_tier: "free" | "subscription" | "rental";
      profile_role: "viewer" | "admin";
      subscription_status:
        | "incomplete"
        | "trialing"
        | "active"
        | "past_due"
        | "canceled"
        | "unpaid";
      purchase_status: "pending" | "completed" | "refunded";
      purchase_type: "rental";
    };
    CompositeTypes: { [_ in never]: never };
  };
};
