import Image from "next/image";
import Link from "next/link";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { VideoRow } from "@/types/database";
import { CatalogBrowser } from "@/components/catalog-browser";

const catalogColumns =
  "id, slug, title, description, kind, status, category, access_tier, rental_price_cents, preview_duration_seconds, parent_video_id, season_number, episode_number, release_year, duration_seconds, poster_url, published_at, created_at, updated_at";

const featuredFallback = {
  src: "https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?auto=format&fit=crop&w=2000&q=80",
  alt: "An atmospheric cinema with a glowing screen",
};

export const dynamic = "force-dynamic";

export default async function CatalogPage() {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("videos")
    .select(catalogColumns)
    .eq("status", "published")
    .neq("kind", "episode")
    .order("published_at", { ascending: false });

  if (error) {
    throw new Error(`Could not load the film catalog: ${error.message}`);
  }

  const videos = (data ?? []) as VideoRow[];

  return (
    <main className="min-h-screen">
      <header className="mx-auto flex max-w-7xl items-center justify-between px-5 py-5 sm:px-8">
        <Link
          href="/"
          aria-label="Frame home"
          className="text-xl font-black tracking-[-0.06em]"
        >
          FRAME<span className="text-[#c9f36a]">.</span>
        </Link>
        <nav className="flex items-center gap-5 text-sm text-zinc-300">
          <Link className="transition hover:text-white" href="/pricing">
            Membership
          </Link>
          <Link
            className="rounded-full border border-white/15 px-4 py-2 transition hover:border-white/40 hover:text-white"
            href="/account"
          >
            Your account
          </Link>
        </nav>
      </header>

      <section className="mx-auto max-w-7xl px-5 pb-9 pt-9 sm:px-8 sm:pt-14">
        <div className="relative isolate overflow-hidden rounded-3xl border border-white/10 bg-[#15171c]">
          <Image
            src={featuredFallback.src}
            alt={featuredFallback.alt}
            width={2000}
            height={1125}
            priority
            quality={78}
            sizes="(max-width: 1280px) 100vw, 1280px"
            className="absolute inset-0 -z-20 h-full w-full object-cover opacity-40"
          />
          <div className="absolute inset-0 -z-10 bg-gradient-to-r from-[#090a0d] via-[#090a0d]/75 to-transparent" />
          <div className="max-w-2xl px-6 py-14 sm:px-12 sm:py-20">
            <p className="mb-4 text-xs font-bold uppercase tracking-[0.25em] text-[#c9f36a]">
              Stories outside the frame
            </p>
            <h1 className="max-w-xl text-4xl font-semibold leading-[1.05] tracking-tight sm:text-6xl">
              Independent film. <span className="text-zinc-400">Up close.</span>
            </h1>
            <p className="mt-5 max-w-lg text-sm leading-6 text-zinc-300 sm:text-base">
              A hand-picked collection of short films from the next generation
              of filmmakers.
            </p>
            <a
              className="mt-8 inline-flex rounded-full bg-[#c9f36a] px-5 py-3 text-sm font-bold text-[#10120b] transition hover:bg-[#d8ff80]"
              href="#films"
            >
              Explore the collection <span className="ml-2" aria-hidden>↓</span>
            </a>
          </div>
        </div>
      </section>

      <section
        id="films"
        className="mx-auto max-w-7xl scroll-mt-6 px-5 pb-20 sm:px-8"
      >
        <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="mb-2 text-xs font-bold uppercase tracking-[0.2em] text-zinc-500">
              The collection
            </p>
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
              Find your next favorite
            </h2>
          </div>
          <p className="text-sm text-zinc-500">
            {videos.length} {videos.length === 1 ? "film" : "films"}
          </p>
        </div>
        <CatalogBrowser videos={videos} />
      </section>

      <footer className="border-t border-white/10 px-5 py-6 text-center text-xs text-zinc-500">
        Frame · Independent stories, shared with care.
      </footer>
    </main>
  );
}
