import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { VideoPlayer } from "@/components/video-player";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { VideoRow } from "@/types/database";

const videoColumns =
  "id, slug, title, description, kind, status, category, access_tier, preview_duration_seconds, parent_video_id, season_number, episode_number, release_year, duration_seconds, poster_url, published_at, created_at, updated_at";

const fallbackPoster =
  "https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?auto=format&fit=crop&w=1400&q=78";

export const dynamic = "force-dynamic";

function formatRuntime(seconds: number | null) {
  if (!seconds) return "Short film";
  const minutes = Math.floor(seconds / 60);
  return `${minutes} min`;
}

export default async function WatchPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const supabase = await createSupabaseServerClient();
  const { data: videoData, error: videoError } = await supabase
    .from("videos")
    .select(videoColumns)
    .eq("slug", slug)
    .eq("status", "published")
    .maybeSingle();

  if (videoError) {
    throw new Error(`Could not load this film: ${videoError.message}`);
  }
  if (!videoData) notFound();

  const video = videoData as VideoRow;
  const seriesId = video.kind === "series" ? video.id : video.parent_video_id;
  let episodes: VideoRow[] = [];
  let seriesTitle = video.kind === "series" ? video.title : null;

  if (seriesId) {
    const [{ data: episodeData, error: episodeError }, parentResult] =
      await Promise.all([
        supabase
          .from("videos")
          .select(videoColumns)
          .eq("parent_video_id", seriesId)
          .eq("kind", "episode")
          .eq("status", "published")
          .order("season_number", { ascending: true })
          .order("episode_number", { ascending: true }),
        video.kind === "episode"
          ? supabase
              .from("videos")
              .select("title")
              .eq("id", seriesId)
              .maybeSingle()
          : Promise.resolve({ data: null, error: null }),
      ]);

    if (episodeError) {
      throw new Error(`Could not load the episode list: ${episodeError.message}`);
    }
    if (parentResult.error) {
      throw new Error(`Could not load the series title: ${parentResult.error.message}`);
    }
    episodes = (episodeData ?? []) as VideoRow[];
    seriesTitle = parentResult.data?.title ?? seriesTitle;
  }

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError) {
    throw new Error(`Could not verify your account: ${authError.message}`);
  }
  const isSignedIn = Boolean(user);
  let isEntitled = video.access_tier === "free";
  if (!isEntitled && user) {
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
    if (subscriptionResult.error) {
      throw new Error(
        `Could not check membership status: ${subscriptionResult.error.message}`,
      );
    }
    if (purchaseResult.error) {
      throw new Error(
        `Could not check film access: ${purchaseResult.error.message}`,
      );
    }
    isEntitled =
      (subscriptionResult.data?.length ?? 0) > 0 ||
      (purchaseResult.data?.length ?? 0) > 0;
  }

  const hasPlayer = video.kind !== "series";
  const poster = video.poster_url || fallbackPoster;

  return (
    <main className="min-h-screen">
      <header className="mx-auto flex max-w-7xl items-center justify-between px-5 py-5 sm:px-8">
        <Link href="/" className="text-xl font-black tracking-[-0.06em]">
          FRAME<span className="text-[#c9f36a]">.</span>
        </Link>
        <Link
          href="/account"
          className="rounded-full border border-white/15 px-4 py-2 text-sm text-zinc-300 transition hover:border-white/40 hover:text-white"
        >
          Your account
        </Link>
      </header>

      <div className="mx-auto max-w-7xl px-5 pb-20 pt-4 sm:px-8">
        <Link
          href="/"
          className="mb-5 inline-flex items-center gap-2 text-sm text-zinc-500 transition hover:text-white"
        >
          <span aria-hidden>←</span> All films
        </Link>

        {hasPlayer ? (
          isEntitled ? (
            <VideoPlayer
              videoId={video.id}
              title={video.title}
              poster={poster}
              durationSeconds={video.duration_seconds}
              isSignedIn={isSignedIn}
            />
          ) : (
            <div className="relative aspect-video overflow-hidden rounded-2xl border border-white/10 bg-[#15171c]">
              <Image
                src={poster}
                alt={`Poster for ${video.title}`}
                width={1400}
                height={788}
                priority
                quality={78}
                sizes="(max-width: 1280px) 100vw, 1280px"
                className="h-full w-full object-cover opacity-70"
              />
              <div className="absolute inset-0 grid place-items-center bg-black/45 p-6 text-center">
                <div className="max-w-md">
                  <span className="inline-flex rounded-full border border-white/20 bg-black/40 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.18em] text-[#c9f36a]">
                    Member film
                  </span>
                  <h2 className="mt-4 text-2xl font-semibold sm:text-4xl">
                    This story is waiting for you.
                  </h2>
                  <p className="mt-3 text-sm leading-6 text-zinc-200">
                    Join Frame to unlock this film and the full collection.
                  </p>
                  <Link
                    href="/pricing"
                    className="mt-6 inline-flex rounded-full bg-[#c9f36a] px-5 py-3 text-sm font-bold text-[#10120b] transition hover:bg-[#d8ff80]"
                  >
                    Explore membership
                  </Link>
                </div>
              </div>
            </div>
          )
        ) : (
          <div className="relative aspect-video overflow-hidden rounded-2xl border border-white/10 bg-[#15171c]">
            <Image
              src={poster}
              alt={`Poster for ${video.title}`}
              width={1400}
              height={788}
              priority
              quality={78}
              sizes="(max-width: 1280px) 100vw, 1280px"
              className="h-full w-full object-cover opacity-60"
            />
            <div className="absolute inset-0 flex flex-col justify-end bg-gradient-to-t from-black/90 via-black/30 to-transparent p-6 sm:p-10">
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#c9f36a]">
                Series
              </p>
              <h1 className="mt-2 text-3xl font-semibold sm:text-5xl">
                {video.title}
              </h1>
              <p className="mt-3 max-w-2xl text-sm text-zinc-300">
                {video.description}
              </p>
            </div>
          </div>
        )}

        <section className="mt-7 grid gap-8 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div>
            <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-500">
              <span>{video.category}</span>
              {video.release_year && (
                <>
                  <span aria-hidden>·</span>
                  <span>{video.release_year}</span>
                </>
              )}
              {video.kind !== "series" && (
                <>
                  <span aria-hidden>·</span>
                  <span>{formatRuntime(video.duration_seconds)}</span>
                </>
              )}
              {video.access_tier === "free" ? (
                <span className="rounded-full border border-[#c9f36a]/30 px-2.5 py-1 text-[#c9f36a]">
                  Free to watch
                </span>
              ) : (
                <span className="rounded-full border border-white/15 px-2.5 py-1 text-zinc-300">
                  Member film
                </span>
              )}
            </div>
            <h1 className="mt-4 text-3xl font-semibold tracking-tight sm:text-4xl">
              {video.title}
            </h1>
            {video.description && (
              <p className="mt-4 max-w-3xl whitespace-pre-line text-sm leading-7 text-zinc-400">
                {video.description}
              </p>
            )}
          </div>

          {episodes.length > 0 && (
            <aside className="rounded-2xl border border-white/10 bg-white/[0.025] p-4">
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-zinc-500">
                Episodes
              </p>
              <h2 className="mt-1 text-lg font-semibold">
                {seriesTitle ?? "More to watch"}
              </h2>
              <ol className="mt-4 space-y-2">
                {episodes.map((episode) => (
                  <li key={episode.id}>
                    <Link
                      href={`/watch/${episode.slug}`}
                      aria-current={episode.id === video.id ? "page" : undefined}
                      className={`flex items-center justify-between gap-3 rounded-xl px-3 py-3 text-sm transition ${
                        episode.id === video.id
                          ? "bg-[#c9f36a]/10 text-[#c9f36a]"
                          : "text-zinc-300 hover:bg-white/[0.06]"
                      }`}
                    >
                      <span>
                        <span className="mr-2 text-xs text-zinc-500">
                          {episode.episode_number
                            ? `${episode.episode_number}.`
                            : ""}
                        </span>
                        {episode.title}
                      </span>
                      <span className="shrink-0 text-xs text-zinc-600">
                        {formatRuntime(episode.duration_seconds)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ol>
            </aside>
          )}
        </section>
      </div>
    </main>
  );
}
