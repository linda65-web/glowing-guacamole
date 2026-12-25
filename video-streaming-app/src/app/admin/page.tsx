import { AdminVideoManager } from "@/components/admin-video-manager";
import { requireAdminPage } from "@/lib/admin-auth";
import type { Json, VideoRow } from "@/types/database";

type AdminStats = {
  active_subscribers: number;
  rentals_last_30_days: number;
  top_videos: { video_id: string; title: string; views: number }[];
};

function isAdminStats(value: Json | null): value is AdminStats {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const stats = value as Record<string, Json | undefined>;
  return (
    typeof stats.active_subscribers === "number" &&
    typeof stats.rentals_last_30_days === "number" &&
    Array.isArray(stats.top_videos) &&
    stats.top_videos.every(
      (video) =>
        Boolean(video) &&
        video !== null &&
        typeof video === "object" &&
        !Array.isArray(video) &&
        typeof video.video_id === "string" &&
        typeof video.title === "string" &&
        typeof video.views === "number",
    )
  );
}

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const { admin, supabase } = await requireAdminPage();
  const [{ data: videos, error: videosError }, { data: stats, error: statsError }] =
    await Promise.all([
      admin
        .from("videos")
        .select("*")
        .order("created_at", { ascending: false }),
      supabase.rpc("admin_dashboard_stats"),
    ]);

  if (videosError) {
    throw new Error(`Could not load videos: ${videosError.message}`);
  }
  if (statsError) {
    throw new Error(`Could not load dashboard statistics: ${statsError.message}`);
  }
  if (!isAdminStats(stats)) {
    throw new Error("Admin dashboard statistics returned an invalid response.");
  }

  return <AdminVideoManager initialVideos={videos as VideoRow[]} stats={stats} />;
}
