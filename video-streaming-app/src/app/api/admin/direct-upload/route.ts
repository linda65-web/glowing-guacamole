import { NextResponse, type NextRequest } from "next/server";
import { getAdminContext } from "@/lib/admin-auth";

type UploadRequest = {
  filename?: unknown;
  fileSize?: unknown;
  durationSeconds?: unknown;
  accessTier?: unknown;
  contentType?: unknown;
};

export async function POST(request: NextRequest) {
  const context = await getAdminContext();
  if (!context) {
    return NextResponse.json(
      { error: "Admin access required." },
      { status: 403 },
    );
  }

  let body: UploadRequest;
  try {
    body = (await request.json()) as UploadRequest;
  } catch {
    return NextResponse.json(
      { error: "Invalid upload request." },
      { status: 400 },
    );
  }

  if (
    typeof body.filename !== "string" ||
    body.filename.trim().length < 1 ||
    body.filename.length > 255 ||
    typeof body.fileSize !== "number" ||
    !Number.isSafeInteger(body.fileSize) ||
    body.fileSize < 1 ||
    body.fileSize > 30 * 1024 * 1024 * 1024 ||
    typeof body.durationSeconds !== "number" ||
    !Number.isInteger(body.durationSeconds) ||
    body.durationSeconds < 1 ||
    body.durationSeconds > 21600 ||
    typeof body.contentType !== "string" ||
    !/^video\/[a-z0-9.+-]+$/i.test(body.contentType) ||
    !["free", "subscription", "rental"].includes(String(body.accessTier))
  ) {
    return NextResponse.json(
      { error: "Check the file name, size, duration, and access tier." },
      { status: 400 },
    );
  }

  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const apiToken = process.env.CLOUDFLARE_API_TOKEN;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  if (!accountId || !apiToken) {
    return NextResponse.json(
      { error: "Cloudflare Stream upload is not configured." },
      { status: 503 },
    );
  }

  let allowedOrigin: string | undefined;
  if (siteUrl) {
    try {
      const parsedSiteUrl = new URL(siteUrl);
      if (!["https:", "http:"].includes(parsedSiteUrl.protocol)) {
        throw new Error("Invalid site protocol.");
      }
      allowedOrigin = parsedSiteUrl.origin;
    } catch {
      return NextResponse.json(
        { error: "The public site URL is invalid." },
        { status: 503 },
      );
    }
  }

  let cloudflareResponse: Response;
  try {
    cloudflareResponse = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/stream/direct_upload`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${apiToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          maxDurationSeconds: body.durationSeconds,
          requireSignedURLs: body.accessTier !== "free",
          meta: { name: body.filename.trim() },
          ...(allowedOrigin ? { allowedOrigins: [allowedOrigin] } : {}),
        }),
        cache: "no-store",
      },
    );
  } catch (error) {
    console.error("Cloudflare direct-upload request failed.", error);
    return NextResponse.json(
      { error: "Could not request a direct-upload URL." },
      { status: 502 },
    );
  }

  if (!cloudflareResponse.ok) {
    console.error(
      "Cloudflare direct-upload request returned an error.",
      cloudflareResponse.status,
    );
    return NextResponse.json(
      { error: "Could not request a direct-upload URL." },
      { status: 502 },
    );
  }

  let result: {
    success?: boolean;
    result?: { uploadURL?: string; uid?: string };
  };
  try {
    result = (await cloudflareResponse.json()) as typeof result;
  } catch {
    return NextResponse.json(
      { error: "Cloudflare returned an invalid upload response." },
      { status: 502 },
    );
  }

  const uploadUrl = result.result?.uploadURL;
  const assetId = result.result?.uid;
  if (!result.success || !uploadUrl || !assetId) {
    console.error("Cloudflare direct-upload response was incomplete.");
    return NextResponse.json(
      { error: "Cloudflare did not return an upload URL." },
      { status: 502 },
    );
  }

  let parsedUploadUrl: URL;
  try {
    parsedUploadUrl = new URL(uploadUrl);
  } catch {
    return NextResponse.json(
      { error: "Cloudflare returned an invalid upload URL." },
      { status: 502 },
    );
  }
  if (
    parsedUploadUrl.protocol !== "https:" ||
    !/(^|\.)cloudflarestream\.com$|(^|\.)videodelivery\.net$/.test(
      parsedUploadUrl.hostname,
    )
  ) {
    return NextResponse.json(
      { error: "Cloudflare returned an untrusted upload URL." },
      { status: 502 },
    );
  }

  return NextResponse.json(
    { uploadUrl, assetId },
    { headers: { "cache-control": "private, no-store" } },
  );
}
