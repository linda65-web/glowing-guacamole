import "server-only";

import type { createSupabaseServerClient } from "@/lib/supabase/server";

type SupabaseServerClient = Awaited<
  ReturnType<typeof createSupabaseServerClient>
>;
type AccessTier = "free" | "subscription" | "rental";

export type ViewerEntitlement = {
  entitled: boolean;
  expiresAt: string | null;
};

export async function viewerCanWatch(
  supabase: SupabaseServerClient,
  videoId: string,
  accessTier: AccessTier,
  userId: string | null,
): Promise<ViewerEntitlement> {
  if (accessTier === "free") return { entitled: true, expiresAt: null };
  if (!userId) return { entitled: false, expiresAt: null };

  if (accessTier === "subscription") {
    const now = new Date().toISOString();
    const { data, error } = await supabase
      .from("subscriptions")
      .select("id, current_period_end, cancel_at_period_end")
      .eq("user_id", userId)
      .gt("current_period_end", now)
      .or(
        "status.in.(active,trialing),and(status.eq.canceled,cancel_at_period_end.eq.true)",
      )
      .order("current_period_end", { ascending: false })
      .limit(1);
    if (error) throw new Error(`Could not check membership: ${error.message}`);
    const subscription = data[0];
    return {
      entitled: Boolean(subscription?.current_period_end),
      expiresAt: subscription?.current_period_end ?? null,
    };
  }

  const { data, error } = await supabase
    .from("purchases")
    .select("id, expires_at")
    .eq("user_id", userId)
    .eq("video_id", videoId)
    .eq("purchase_type", "rental")
    .eq("status", "completed")
    .gt("expires_at", new Date().toISOString())
    .limit(1);
  if (error) throw new Error(`Could not check rental access: ${error.message}`);
  const rental = data[0];
  return {
    entitled: Boolean(rental?.expires_at),
    expiresAt: rental?.expires_at ?? null,
  };
}
