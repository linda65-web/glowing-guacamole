import "server-only";

import { unstable_cache } from "next/cache";
import { createClient } from "@supabase/supabase-js";
import type { Database, VideoRow } from "@/types/database";

const catalogColumns =
  "id, slug, title, description, kind, status, category, access_tier, rental_price_cents, preview_duration_seconds, parent_video_id, season_number, episode_number, release_year, duration_seconds, poster_url, published_at, created_at, updated_at";

export const getPublicCatalog = unstable_cache(
  async (): Promise<VideoRow[]> => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !anonKey) {
      throw new Error("Supabase URL and anon key must be configured.");
    }

    const supabase = createClient<Database>(url, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data, error } = await supabase
      .from("videos")
      .select(catalogColumns)
      .eq("status", "published")
      .neq("kind", "episode")
      .order("published_at", { ascending: false });

    if (error) {
      throw new Error(`Could not load the film catalog: ${error.message}`);
    }

    return data as VideoRow[];
  },
  ["public-film-catalog-v1"],
  { revalidate: 60, tags: ["public-catalog"] },
);
