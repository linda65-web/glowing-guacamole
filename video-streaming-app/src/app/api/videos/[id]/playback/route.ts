import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

type VideoAccess = {
  id: string;
  status: "draft" | "published" | "archived";
  access_tier: "free" | "paid";
};

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const supabase = await createSupabaseServerClient();
  const { data: videoData, error: videoError } = await supabase
    .from("videos")
    .select("id, status, access_tier")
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
  const video = videoData as VideoAccess;

  if (video.access_tier === "paid") {
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();
    if (authError) {
      return NextResponse.json(
        { error: "Could not verify your account." },
        { status: 401 },
      );
    }
    if (!user) {
      return NextResponse.json(
        { error: "A membership or purchase is required." },
        { status: 401 },
      );
    }

    const [subscriptionResult, purchaseResult] = await Promise.all([
      supabase
        .from("subscriptions")
        .select("id")
        .eq("user_id", user.id)
        .in("status", ["active", "trialing"])
        .limit(1),
      supabase
        .from("purchases")
        .select("id")
        .eq("user_id", user.id)
        .eq("video_id", video.id)
        .eq("status", "completed")
        .limit(1),
    ]);

    if (subscriptionResult.error || purchaseResult.error) {
      return NextResponse.json(
        { error: "Could not verify film access." },
        { status: 500 },
      );
    }
    if (
      !subscriptionResult.data?.length &&
      !purchaseResult.data?.length
    ) {
      return NextResponse.json(
        { error: "A membership or purchase is required." },
        { status: 403 },
      );
    }
  }

  const admin = createSupabaseAdminClient();
  const { data: source, error: sourceError } = await admin
    .from("videos")
    .select("cloudflare_video_id")
    .eq("id", video.id)
    .maybeSingle();
  if (sourceError) {
    return NextResponse.json(
      { error: "Could not load the film source." },
      { status: 500 },
    );
  }
  if (!source?.cloudflare_video_id) {
    return NextResponse.json(
      { error: "This film does not have a stream source yet." },
      { status: 503 },
    );
  }

  const customerCode = process.env.NEXT_PUBLIC_CLOUDFLARE_STREAM_CUSTOMER_CODE;
  if (!customerCode) {
    return NextResponse.json(
      { error: "Cloudflare Stream is not configured." },
      { status: 503 },
    );
  }

  let playbackId = source.cloudflare_video_id;
  if (video.access_tier === "paid") {
    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
    const apiToken = process.env.CLOUDFLARE_API_TOKEN;
    if (!accountId || !apiToken) {
      return NextResponse.json(
        { error: "Secure paid playback is not configured." },
        { status: 503 },
      );
    }

    let tokenResponse: Response;
    try {
      tokenResponse = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${accountId}/stream/${source.cloudflare_video_id}/token`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${apiToken}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            exp: Math.floor(Date.now() / 1000) + 60 * 60,
          }),
          cache: "no-store",
        },
      );
    } catch (error) {
      console.error("Cloudflare Stream token request failed.", error);
      return NextResponse.json(
        { error: "Could not prepare secure playback." },
        { status: 502 },
      );
    }

    if (!tokenResponse.ok) {
      console.error(
        "Cloudflare Stream token request returned an error.",
        tokenResponse.status,
      );
      return NextResponse.json(
        { error: "Could not prepare secure playback." },
        { status: 502 },
      );
    }

    const tokenBody = (await tokenResponse.json()) as {
      success?: boolean;
      result?: { token?: string };
    };
    if (!tokenBody.success || !tokenBody.result?.token) {
      console.error("Cloudflare Stream token response was incomplete.");
      return NextResponse.json(
        { error: "Could not prepare secure playback." },
        { status: 502 },
      );
    }
    playbackId = tokenBody.result.token;
  }

  return NextResponse.json(
    {
      hlsUrl: `https://customer-${customerCode}.cloudflarestream.com/${playbackId}/manifest/video.m3u8`,
    },
    { headers: { "cache-control": "private, no-store" } },
  );
}
