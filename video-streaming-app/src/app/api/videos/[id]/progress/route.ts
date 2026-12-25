import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

async function getVideo(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  id: string,
) {
  return supabase
    .from("videos")
    .select("id, duration_seconds")
    .eq("id", id)
    .eq("status", "published")
    .maybeSingle();
}

async function getUser(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
) {
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error) {
    return {
      response: NextResponse.json(
        { error: "Could not verify your account." },
        { status: 401 },
      ),
      user: null,
    };
  }
  if (!user) {
    return {
      response: NextResponse.json(
        { error: "Sign in to sync playback progress." },
        { status: 401 },
      ),
      user: null,
    };
  }
  return { response: null, user };
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const supabase = await createSupabaseServerClient();
  const { response, user } = await getUser(supabase);
  if (response || !user) return response;

  const { data: video, error: videoError } = await getVideo(supabase, id);
  if (videoError) {
    return NextResponse.json(
      { error: "Could not verify film availability." },
      { status: 500 },
    );
  }
  if (!video) {
    return NextResponse.json({ error: "Film not found." }, { status: 404 });
  }

  const { data, error } = await supabase
    .from("video_progress")
    .select("position_seconds")
    .eq("user_id", user.id)
    .eq("video_id", video.id)
    .maybeSingle();
  if (error) {
    return NextResponse.json(
      { error: "Could not load your saved playback position." },
      { status: 500 },
    );
  }
  return NextResponse.json(
    { positionSeconds: data?.position_seconds ?? 0 },
    { headers: { "cache-control": "private, no-store" } },
  );
}

async function saveProgress(
  request: NextRequest,
  params: Promise<{ id: string }>,
) {
  const { id } = await params;
  const supabase = await createSupabaseServerClient();
  const { response, user } = await getUser(supabase);
  if (response || !user) return response;

  const { data: video, error: videoError } = await getVideo(supabase, id);
  if (videoError) {
    return NextResponse.json(
      { error: "Could not verify film availability." },
      { status: 500 },
    );
  }
  if (!video) {
    return NextResponse.json({ error: "Film not found." }, { status: 404 });
  }

  let body: { positionSeconds?: unknown };
  try {
    body = (await request.json()) as { positionSeconds?: unknown };
  } catch {
    return NextResponse.json({ error: "Invalid progress data." }, { status: 400 });
  }
  const positionSeconds = body.positionSeconds;
  if (
    typeof positionSeconds !== "number" ||
    !Number.isInteger(positionSeconds) ||
    positionSeconds < 0 ||
    (video.duration_seconds !== null &&
      positionSeconds > video.duration_seconds)
  ) {
    return NextResponse.json(
      { error: "Playback position is outside the film duration." },
      { status: 400 },
    );
  }

  const { error } = await supabase.from("video_progress").upsert(
    {
      user_id: user.id,
      video_id: video.id,
      position_seconds: positionSeconds,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,video_id" },
  );
  if (error) {
    return NextResponse.json(
      { error: "Could not save your playback position." },
      { status: 500 },
    );
  }
  return NextResponse.json({ saved: true });
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return saveProgress(request, params);
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return saveProgress(request, params);
}
