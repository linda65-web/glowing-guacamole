"use client";

import { useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import type { VideoRow } from "@/types/database";

const fallbackPoster =
  "https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?auto=format&fit=crop&w=900&q=72";

function filmLength(seconds: number | null) {
  if (!seconds) return "Short film";
  const minutes = Math.round(seconds / 60);
  return `${minutes} min`;
}

export function CatalogBrowser({ videos }: { videos: VideoRow[] }) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const categories = useMemo(
    () => ["All", ...new Set(videos.map((video) => video.category))],
    [videos],
  );
  const filteredVideos = videos.filter((video) => {
    const matchesCategory = category === "All" || video.category === category;
    const searchText =
      `${video.title} ${video.description ?? ""} ${video.category}`.toLowerCase();
    return matchesCategory && searchText.includes(query.trim().toLowerCase());
  });

  return (
    <div>
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div
          aria-label="Filter by category"
          className="flex max-w-full gap-2 overflow-x-auto pb-1"
        >
          {categories.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setCategory(item)}
              aria-pressed={category === item}
              className={`shrink-0 rounded-full border px-4 py-2 text-xs font-semibold transition ${
                category === item
                  ? "border-[#c9f36a] bg-[#c9f36a] text-[#10120b]"
                  : "border-white/10 text-zinc-400 hover:border-white/30 hover:text-white"
              }`}
            >
              {item}
            </button>
          ))}
        </div>
        <label className="relative block w-full sm:max-w-xs">
          <span className="sr-only">Search films</span>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500"
          >
            ⌕
          </span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search films"
            className="w-full rounded-full border border-white/10 bg-white/[0.03] py-2.5 pl-9 pr-4 text-sm outline-none transition placeholder:text-zinc-600 focus:border-[#c9f36a]/60"
          />
        </label>
      </div>

      {filteredVideos.length ? (
        <div className="grid grid-cols-1 gap-x-5 gap-y-8 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filteredVideos.map((video) => (
            <Link
              key={video.id}
              href={`/watch/${video.slug}`}
              className="group min-w-0"
            >
              <div className="relative aspect-video overflow-hidden rounded-xl border border-white/10 bg-[#17191e]">
                <Image
                  src={video.poster_url || fallbackPoster}
                  alt={`Poster for ${video.title}`}
                  width={640}
                  height={360}
                  loading="lazy"
                  quality={72}
                  unoptimized
                  sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw"
                  className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]"
                />
                <span className="absolute left-3 top-3 rounded-full bg-black/70 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-white backdrop-blur">
                  {video.access_tier === "subscription"
                    ? "Members"
                    : video.access_tier === "rental"
                      ? "Rental"
                      : "Free"}
                </span>
                <span className="absolute bottom-3 right-3 rounded bg-black/75 px-2 py-1 text-[11px] text-white">
                  {filmLength(video.duration_seconds)}
                </span>
              </div>
              <div className="mt-3 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="truncate text-base font-semibold transition group-hover:text-[#c9f36a]">
                    {video.title}
                  </h3>
                  <p className="mt-1 truncate text-xs text-zinc-500">
                    {video.category}
                    {video.release_year ? ` · ${video.release_year}` : ""}
                  </p>
                </div>
                <span className="mt-1 shrink-0 text-zinc-600 transition group-hover:translate-x-1 group-hover:text-[#c9f36a]">
                  →
                </span>
              </div>
            </Link>
          ))}
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed border-white/10 px-6 py-16 text-center">
          <p className="text-base font-medium text-zinc-300">No films found</p>
          <p className="mt-2 text-sm text-zinc-500">
            Try another search or choose a different category.
          </p>
        </div>
      )}
    </div>
  );
}
