import type { VideoRow } from "@/types/database";

export type AdminVideoPayload = {
  title: string;
  slug: string;
  description: string | null;
  category: string;
  duration_seconds: number;
  poster_url: string | null;
  cloudflare_video_id: string;
  access_tier: VideoRow["access_tier"];
  rental_price_cents: number | null;
  status: "draft" | "published";
  published_at: string | null;
};

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const cloudflareIdPattern = /^[A-Za-z0-9_-]{8,128}$/;

function isOptionalUrl(value: unknown): value is string | null {
  if (value === null || value === "") return true;
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function parseAdminVideoPayload(
  value: unknown,
  existingPublishedAt?: string | null,
): AdminVideoPayload | null {
  if (!value || typeof value !== "object") return null;
  const body = value as Record<string, unknown>;
  const {
    title,
    slug,
    description,
    category,
    durationSeconds,
    thumbnailUrl,
    streamAssetId,
    accessTier,
    rentalPriceCents,
    status,
  } = body;

  if (
    typeof title !== "string" ||
    title.trim().length < 1 ||
    title.trim().length > 160 ||
    typeof slug !== "string" ||
    !slugPattern.test(slug) ||
    typeof description !== "string" ||
    description.length > 10000 ||
    typeof category !== "string" ||
    category.trim().length < 1 ||
    category.trim().length > 80 ||
    typeof durationSeconds !== "number" ||
    !Number.isInteger(durationSeconds) ||
    durationSeconds < 1 ||
    durationSeconds > 86400 ||
    !isOptionalUrl(thumbnailUrl) ||
    typeof streamAssetId !== "string" ||
    !cloudflareIdPattern.test(streamAssetId) ||
    !["free", "subscription", "rental"].includes(String(accessTier)) ||
    !["draft", "published"].includes(String(status))
  ) {
    return null;
  }

  if (
    accessTier === "rental" &&
    (typeof rentalPriceCents !== "number" ||
      !Number.isInteger(rentalPriceCents) ||
      rentalPriceCents < 0 ||
      rentalPriceCents > 1_000_000)
  ) {
    return null;
  }

  return {
    title: title.trim(),
    slug,
    description: description.trim() || null,
    category: category.trim(),
    duration_seconds: durationSeconds,
    poster_url: thumbnailUrl || null,
    cloudflare_video_id: streamAssetId,
    access_tier: accessTier as VideoRow["access_tier"],
    rental_price_cents:
      accessTier === "rental" ? (rentalPriceCents as number) : null,
    status: status === "published" ? "published" : "draft",
    published_at:
      status === "published"
        ? (existingPublishedAt ?? new Date().toISOString())
        : null,
  };
}
