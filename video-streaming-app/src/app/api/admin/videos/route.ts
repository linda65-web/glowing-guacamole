import { revalidateTag } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { parseAdminVideoPayload } from "@/lib/admin-video";
import { getAdminContext } from "@/lib/admin-auth";
import { setStreamRequiresSignedUrls } from "@/lib/cloudflare-stream";

async function getAuthorizedAdmin() {
  const context = await getAdminContext();
  if (!context) {
    return {
      context: null,
      response: NextResponse.json(
        { error: "Admin access required." },
        { status: 403 },
      ),
    };
  }
  return { context, response: null };
}

export async function GET() {
  const { context, response } = await getAuthorizedAdmin();
  if (!context) return response;

  const [{ data: videos, error: videosError }, { data: stats, error: statsError }] =
    await Promise.all([
      context.admin.from("videos").select("*").order("created_at", {
        ascending: false,
      }),
      context.supabase.rpc("admin_dashboard_stats"),
    ]);

  if (videosError) {
    console.error("Could not load admin video catalog.", videosError);
    return NextResponse.json(
      { error: "Could not load videos." },
      { status: 500 },
    );
  }
  if (statsError) {
    console.error("Could not load admin dashboard stats.", statsError);
    return NextResponse.json(
      { error: "Could not load dashboard statistics." },
      { status: 500 },
    );
  }

  return NextResponse.json(
    { videos, stats },
    { headers: { "cache-control": "private, no-store" } },
  );
}

export async function POST(request: NextRequest) {
  const { context, response } = await getAuthorizedAdmin();
  if (!context) return response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid video data." }, { status: 400 });
  }
  const payload = parseAdminVideoPayload(body);
  if (!payload) {
    return NextResponse.json(
      { error: "Check the video fields and try again." },
      { status: 400 },
    );
  }

  const { data: duplicateAsset, error: duplicateError } = await context.admin
    .from("videos")
    .select("id")
    .eq("cloudflare_video_id", payload.cloudflare_video_id)
    .maybeSingle();
  if (duplicateError) {
    console.error("Could not verify the video asset is unused.", duplicateError);
    return NextResponse.json(
      { error: "Could not verify the video asset." },
      { status: 500 },
    );
  }
  if (duplicateAsset) {
    return NextResponse.json(
      { error: "That stream asset is already assigned to a video." },
      { status: 409 },
    );
  }

  const { data: duplicateSlug, error: duplicateSlugError } = await context.admin
    .from("videos")
    .select("id")
    .eq("slug", payload.slug)
    .maybeSingle();
  if (duplicateSlugError) {
    console.error("Could not verify the video slug is unused.", duplicateSlugError);
    return NextResponse.json(
      { error: "Could not verify the video slug." },
      { status: 500 },
    );
  }
  if (duplicateSlug) {
    return NextResponse.json(
      { error: "That slug is already in use." },
      { status: 409 },
    );
  }

  try {
    await setStreamRequiresSignedUrls(
      payload.cloudflare_video_id,
      payload.access_tier !== "free",
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Could not configure the video asset.",
      },
      { status: 502 },
    );
  }

  const { data, error } = await context.admin
    .from("videos")
    .insert(payload)
    .select("*")
    .single();
  if (error) {
    console.error("Could not create admin video.", error);
    const status = error.code === "23505" ? 409 : 500;
    return NextResponse.json(
      { error: status === 409 ? "That slug is already in use." : "Could not save video." },
      { status },
    );
  }
  revalidateTag("public-catalog");
  return NextResponse.json({ video: data }, { status: 201 });
}
