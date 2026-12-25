import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { viewerCanWatch } from "@/lib/video-access";

type VideoAccess = {
  id: string;
  status: "draft" | "published" | "archived";
  access_tier: "free" | "subscription" | "rental";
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
  let entitlement;
  try {
    entitlement = await viewerCanWatch(
      supabase,
      video.id,
      video.access_tier,
      user?.id ?? null,
    );
  } catch (error) {
    console.error("Could not verify playback entitlement.", error);
    return NextResponse.json(
      { error: "Could not verify film access." },
      { status: 500 },
    );
  }
  if (!entitlement.entitled) {
    return NextResponse.json(
      { error: "A current membership or rental is required." },
      { status: 403 },
    );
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
  let playbackExpiresAt: string | null = null;
  if (video.access_tier !== "free") {
    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
    const apiToken = process.env.CLOUDFLARE_API_TOKEN;
    if (!accountId || !apiToken) {
      return NextResponse.json(
        { error: "Secure paid playback is not configured." },
        { status: 503 },
      );
    }

    if (!user || !entitlement.expiresAt) {
      return NextResponse.json(
        { error: "A current membership or rental is required." },
        { status: 403 },
      );
    }

    const rateLimiter = createSupabaseAdminClient();
    const { data: withinLimit, error: rateLimitError } = await rateLimiter.rpc(
      "consume_playback_token_limit",
      {
        p_user_id: user.id,
        p_limit: 12,
        p_window_seconds: 900,
      },
    );
    if (rateLimitError) {
      console.error("Could not enforce playback token rate limit.", rateLimitError);
      return NextResponse.json(
        { error: "Playback is temporarily unavailable." },
        { status: 503 },
      );
    }
    if (!withinLimit) {
      return NextResponse.json(
        { error: "Too many playback refreshes. Try again shortly." },
        { status: 429, headers: { "retry-after": "900" } },
      );
    }

    const now = Math.floor(Date.now() / 1000);
    const entitlementExpiry = Math.floor(
      new Date(entitlement.expiresAt).getTime() / 1000,
    );
    const tokenExpiry = Math.min(now + 10 * 60, entitlementExpiry);
    if (!Number.isFinite(tokenExpiry) || tokenExpiry <= now) {
      return NextResponse.json(
        { error: "Your playback entitlement has expired." },
        { status: 403 },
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
            exp: tokenExpiry,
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
    playbackExpiresAt = new Date(tokenExpiry * 1000).toISOString();
  }

  return NextResponse.json(
    {
      hlsUrl: `https://customer-${customerCode}.cloudflarestream.com/${playbackId}/manifest/video.m3u8`,
      expiresAt: playbackExpiresAt,
    },
    { headers: { "cache-control": "private, no-store" } },
  );
}
