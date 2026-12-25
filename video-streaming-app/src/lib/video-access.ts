import "server-only";

import type { createSupabaseServerClient } from "@/lib/supabase/server";

type SupabaseServerClient = Awaited<
  ReturnType<typeof createSupabaseServerClient>
>;
type AccessTier = "free" | "subscription" | "rental";

export async function viewerCanWatch(
  supabase: SupabaseServerClient,
  videoId: string,
  accessTier: AccessTier,
  userId: string | null,
) {
  if (accessTier === "free") return true;
  if (!userId) return false;

  if (accessTier === "subscription") {
    const { data, error } = await supabase
      .from("subscriptions")
      .select("id, current_period_end")
      .eq("user_id", userId)
      .in("status", ["active", "trialing"])
      .limit(1);
    if (error) throw new Error(`Could not check membership: ${error.message}`);
    const now = Date.now();
    return data.some(
      (subscription) =>
        !subscription.current_period_end ||
        new Date(subscription.current_period_end).getTime() > now,
    );
  }

  const { data, error } = await supabase
    .from("purchases")
    .select("id")
    .eq("user_id", userId)
    .eq("video_id", videoId)
    .eq("purchase_type", "rental")
    .eq("status", "completed")
    .gt("expires_at", new Date().toISOString())
    .limit(1);
  if (error) throw new Error(`Could not check rental access: ${error.message}`);
  return data.length > 0;
}
