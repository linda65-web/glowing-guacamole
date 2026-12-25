import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { viewerCanWatch } from "@/lib/video-access";

type VideoAccess = {
  id: string;
  access_tier: "free" | "subscription" | "rental";
};

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const supabase = await createSupabaseServerClient();
  const { data: videoData, error: videoError } = await supabase
    .from("videos")
    .select("id, access_tier")
    .eq("id", id)
    .eq("status", "published")
    .maybeSingle();

  if (videoError) {
    return NextResponse.json(
      { error: "Could not verify film availability." },
      { status: 500 },
    );
  }
  if (!videoData) {
    return NextResponse.json({ error: "Film not found." }, { status: 404 });
  }

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError && authError.name !== "AuthSessionMissingError") {
    return NextResponse.json(
      { error: "Could not verify your account." },
      { status: 401 },
    );
  }
  if (!user) {
    return NextResponse.json({ recorded: false });
  }

  let canWatch: boolean;
  try {
    const entitlement = await viewerCanWatch(
      supabase,
      videoData.id,
      (videoData as VideoAccess).access_tier,
      user?.id ?? null,
    );
    canWatch = entitlement.entitled;
  } catch (error) {
    console.error("Could not verify view entitlement.", error);
    return NextResponse.json(
      { error: "Could not verify film access." },
      { status: 500 },
    );
  }
  if (!canWatch) {
    return NextResponse.json({ error: "Film access required." }, { status: 403 });
  }

  const admin = createSupabaseAdminClient();
  const { error } = await admin.from("video_views").upsert(
    { video_id: id, viewer_id: user.id },
    {
      onConflict: "video_id,viewer_id,viewed_on",
      ignoreDuplicates: true,
    },
  );
  if (error) {
    console.error("Could not record video view.", error);
    return NextResponse.json(
      { error: "Could not record this view." },
      { status: 500 },
    );
  }
  return NextResponse.json({ recorded: true });
}
