import { revalidateTag } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { getAdminContext } from "@/lib/admin-auth";
import { parseAdminVideoPayload } from "@/lib/admin-video";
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

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { context, response } = await getAuthorizedAdmin();
  if (!context) return response;
  const { id } = await params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid video data." }, { status: 400 });
  }

  const { data: existing, error: existingError } = await context.admin
    .from("videos")
    .select("status, published_at")
    .eq("id", id)
    .maybeSingle();
  if (existingError) {
    console.error("Could not load video before updating.", existingError);
    return NextResponse.json(
      { error: "Could not load video." },
      { status: 500 },
    );
  }
  if (!existing) {
    return NextResponse.json({ error: "Video not found." }, { status: 404 });
  }

  const payload = parseAdminVideoPayload(
    body,
    existing.status === "published" ? existing.published_at : null,
  );
  if (!payload) {
    return NextResponse.json(
      { error: "Check the video fields and try again." },
      { status: 400 },
    );
  }

  const [{ data: duplicateAsset, error: duplicateAssetError }, { data: duplicateSlug, error: duplicateSlugError }] =
    await Promise.all([
      context.admin
        .from("videos")
        .select("id")
        .eq("cloudflare_video_id", payload.cloudflare_video_id)
        .neq("id", id)
        .maybeSingle(),
      context.admin
        .from("videos")
        .select("id")
        .eq("slug", payload.slug)
        .neq("id", id)
        .maybeSingle(),
    ]);
  if (duplicateAssetError || duplicateSlugError) {
    console.error(
      "Could not verify the updated video identifiers.",
      duplicateAssetError ?? duplicateSlugError,
    );
    return NextResponse.json(
      { error: "Could not verify the video identifiers." },
      { status: 500 },
    );
  }
  if (duplicateAsset || duplicateSlug) {
    return NextResponse.json(
      {
        error: duplicateAsset
          ? "That stream asset is already assigned to another video."
          : "That slug is already in use.",
      },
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
    .update(payload)
    .eq("id", id)
    .select("*")
    .maybeSingle();
  if (error) {
    console.error("Could not update admin video.", error);
    const status = error.code === "23505" ? 409 : 500;
    return NextResponse.json(
      {
        error:
          status === 409
            ? "That slug is already in use."
            : "Could not update video.",
      },
      { status },
    );
  }
  if (!data) {
    return NextResponse.json({ error: "Video not found." }, { status: 404 });
  }
  revalidateTag("public-catalog");
  return NextResponse.json({ video: data });
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { context, response } = await getAuthorizedAdmin();
  if (!context) return response;
  const { id } = await params;

  const { data, error } = await context.admin
    .from("videos")
    .delete()
    .eq("id", id)
    .select("id")
    .maybeSingle();
  if (error) {
    console.error("Could not delete admin video.", error);
    return NextResponse.json(
      { error: "Could not delete video; check for dependent rentals." },
      { status: 500 },
    );
  }
  if (!data) {
    return NextResponse.json({ error: "Video not found." }, { status: 404 });
  }
  revalidateTag("public-catalog");
  return NextResponse.json({ deleted: true });
}
