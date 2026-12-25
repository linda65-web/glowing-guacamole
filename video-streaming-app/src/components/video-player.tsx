"use client";

import type Hls from "hls.js";
import { useCallback, useEffect, useRef, useState } from "react";

type VideoPlayerProps = {
  videoId: string;
  title: string;
  poster: string;
  durationSeconds: number | null;
  isSignedIn: boolean;
};

type PlaybackResponse = { hlsUrl: string; expiresAt: string | null };
type ProgressResponse = { positionSeconds: number };
type QualityLevel = { height: number };

function formatTime(seconds: number) {
  if (!Number.isFinite(seconds)) return "0:00";
  const safeSeconds = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safeSeconds / 60);
  return `${minutes}:${String(safeSeconds % 60).padStart(2, "0")}`;
}

export function VideoPlayer({
  videoId,
  title,
  poster,
  durationSeconds,
  isSignedIn,
}: VideoPlayerProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const resumePositionRef = useRef(0);
  const viewRecordedRef = useRef(false);
  const [isInView, setIsInView] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [progressError, setProgressError] = useState("");
  const [levels, setLevels] = useState<QualityLevel[]>([]);
  const [quality, setQuality] = useState("auto");
  const [speed, setSpeed] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [mediaDuration, setMediaDuration] = useState(durationSeconds ?? 0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [hasLoadedProgress, setHasLoadedProgress] = useState(false);
  const [canSelectQuality, setCanSelectQuality] = useState(false);

  const saveProgress = useCallback(async () => {
    const video = videoRef.current;
    if (!video) return;
    const positionSeconds = Math.floor(video.currentTime);

    if (!isSignedIn) {
      localStorage.setItem(`frame-progress:${videoId}`, String(positionSeconds));
      return;
    }

    const response = await fetch(`/api/videos/${videoId}/progress`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ positionSeconds }),
      keepalive: true,
    });
    if (!response.ok) {
      throw new Error("Could not save your playback position.");
    }
  }, [isSignedIn, videoId]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setIsInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: "160px", threshold: 0.1 },
    );
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let disposed = false;
    let hls: Hls | null = null;
    let HlsConstructor: typeof import("hls.js").default | null = null;
    let refreshTimer: number | null = null;
    const video = videoRef.current;
    if (!isInView || !video) return;
    const media = video;

    async function requestPlayback(): Promise<PlaybackResponse> {
      const response = await fetch(`/api/videos/${videoId}/playback`, {
        cache: "no-store",
      });
      const result = (await response.json()) as PlaybackResponse & {
        error?: string;
      };
      if (!response.ok || !result.hlsUrl) {
        throw new Error(result.error ?? "This film is not available to play.");
      }
      return result;
    }

    function scheduleRefresh(expiresAt: string | null) {
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
      if (!expiresAt) return;
      const remainingMs = Date.parse(expiresAt) - Date.now();
      const refreshInMs = Math.max(
        1000,
        remainingMs - Math.min(60_000, remainingMs * 0.1),
      );
      refreshTimer = window.setTimeout(() => {
        void refreshPlayback();
      }, refreshInMs);
    }

    async function refreshPlayback() {
      try {
        const nextPlayback = await requestPlayback();
        if (disposed) return;
        scheduleRefresh(nextPlayback.expiresAt);

        const wasPlaying = !media.paused;
        const resumeAt = media.currentTime;
        if (hls && HlsConstructor) {
          const instance = hls;
          const event = HlsConstructor.Events.MANIFEST_PARSED;
          const handleRefreshedManifest = () => {
            instance.off(event, handleRefreshedManifest);
            if (resumeAt > 0 && Number.isFinite(resumeAt)) {
              media.currentTime = resumeAt;
            }
            if (wasPlaying) void media.play();
          };
          instance.on(event, handleRefreshedManifest);
          instance.loadSource(nextPlayback.hlsUrl);
          return;
        }

        const restoreNativePlayback = () => {
          media.removeEventListener("loadedmetadata", restoreNativePlayback);
          if (resumeAt > 0 && Number.isFinite(resumeAt)) {
            media.currentTime = resumeAt;
          }
          if (wasPlaying) void media.play();
        };
        media.addEventListener("loadedmetadata", restoreNativePlayback);
        media.src = nextPlayback.hlsUrl;
        media.load();
      } catch (error) {
        if (!disposed) {
          setErrorMessage(
            error instanceof Error
              ? error.message
              : "Could not refresh playback access.",
          );
          media.pause();
        }
      }
    }

    async function loadPlayback() {
      try {
        const playback = await requestPlayback();
        if (disposed) return;
        scheduleRefresh(playback.expiresAt);

        if (media.canPlayType("application/vnd.apple.mpegurl")) {
          media.src = playback.hlsUrl;
          media.load();
          setIsLoading(false);
        } else {
          const HlsModule = await import("hls.js");
          if (disposed) return;
          HlsConstructor = HlsModule.default;
          if (!HlsConstructor.isSupported()) {
            throw new Error("HLS playback is not supported in this browser.");
          }
          setCanSelectQuality(true);
          hls = new HlsConstructor({
            capLevelToPlayerSize: true,
            maxBufferLength: 20,
            backBufferLength: 30,
          });
          hlsRef.current = hls;
          hls.on(HlsConstructor.Events.MANIFEST_PARSED, (_event, data) => {
            setLevels(data.levels.map((level) => ({ height: level.height })));
            setIsLoading(false);
          });
          hls.on(HlsConstructor.Events.ERROR, (_event, data) => {
            if (data.fatal) {
              setErrorMessage("Playback failed. Please try reloading the film.");
              setIsLoading(false);
            }
          });
          hls.attachMedia(media);
          hls.loadSource(playback.hlsUrl);
        }
      } catch (error) {
        if (!disposed) {
          setErrorMessage(
            error instanceof Error ? error.message : "Could not load playback.",
          );
          setIsLoading(false);
        }
      }
    }

    void loadPlayback();
    return () => {
      disposed = true;
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
      hls?.destroy();
      hlsRef.current = null;
    };
  }, [isInView, videoId]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !hasLoadedProgress) return;

    const handleMetadata = () => {
      setMediaDuration(video.duration || durationSeconds || 0);
      if (resumePositionRef.current > 0 && video.duration > resumePositionRef.current) {
        video.currentTime = resumePositionRef.current;
      }
    };
    const handleTimeUpdate = () => setCurrentTime(video.currentTime);
    const handlePlay = () => {
      setIsPlaying(true);
      if (isSignedIn && !viewRecordedRef.current) {
        viewRecordedRef.current = true;
        void fetch(`/api/videos/${videoId}/view`, { method: "POST" }).catch(
          (error: unknown) => {
            setProgressError(
              error instanceof Error ? error.message : "View could not be recorded.",
            );
          },
        );
      }
    };
    const handlePause = () => {
      setIsPlaying(false);
      void saveProgress().catch((error: unknown) => {
        setProgressError(
          error instanceof Error ? error.message : "Progress could not be saved.",
        );
      });
    };

    video.addEventListener("loadedmetadata", handleMetadata);
    video.addEventListener("timeupdate", handleTimeUpdate);
    video.addEventListener("play", handlePlay);
    video.addEventListener("pause", handlePause);
    if (video.readyState >= 1) handleMetadata();
    setHasLoadedProgress(true);
    return () => {
      video.removeEventListener("loadedmetadata", handleMetadata);
      video.removeEventListener("timeupdate", handleTimeUpdate);
      video.removeEventListener("play", handlePlay);
      video.removeEventListener("pause", handlePause);
    };
  }, [durationSeconds, hasLoadedProgress, isSignedIn, saveProgress, videoId]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !isInView) return;

    async function loadResumePosition() {
      try {
        if (!isSignedIn) {
          resumePositionRef.current =
            Number(localStorage.getItem(`frame-progress:${videoId}`)) || 0;
        } else {
          const response = await fetch(`/api/videos/${videoId}/progress`, {
            cache: "no-store",
          });
          if (!response.ok) {
            throw new Error("Could not load your saved playback position.");
          }
          const result = (await response.json()) as ProgressResponse;
          resumePositionRef.current = result.positionSeconds;
        }
        if (video && resumePositionRef.current > 0 && video.readyState >= 1) {
          video.currentTime = resumePositionRef.current;
        }
      } catch (error) {
        setProgressError(
          error instanceof Error ? error.message : "Progress could not be loaded.",
        );
      } finally {
        setHasLoadedProgress(true);
      }
    }

    void loadResumePosition();
  }, [isInView, isSignedIn, videoId]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      if (videoRef.current && !videoRef.current.paused) {
        void saveProgress().catch((error: unknown) => {
          setProgressError(
            error instanceof Error ? error.message : "Progress could not be saved.",
          );
        });
      }
    }, 15_000);
    const handlePageHide = () => {
      const video = videoRef.current;
      if (!video || !hasLoadedProgress) return;
      const positionSeconds = Math.floor(video.currentTime);
      if (!isSignedIn) {
        localStorage.setItem(`frame-progress:${videoId}`, String(positionSeconds));
      } else {
        const payload = new Blob([JSON.stringify({ positionSeconds })], {
          type: "application/json",
        });
        navigator.sendBeacon(`/api/videos/${videoId}/progress`, payload);
      }
    };
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("pagehide", handlePageHide);
    };
  }, [hasLoadedProgress, isSignedIn, saveProgress, videoId]);

  useEffect(() => {
    const instance = hlsRef.current;
    if (!instance) return;
    if (quality === "auto") {
      instance.autoLevelCapping = -1;
      instance.currentLevel = -1;
      return;
    }
    const maxHeight = Number(quality);
    const eligible = instance.levels
      .map((level, index) => ({ height: level.height, index }))
      .filter((level) => level.height <= maxHeight);
    const levelIndex =
      eligible.reduce(
        (best, level) => (level.height > best.height ? level : best),
        { height: 0, index: 0 },
      ).index;
    instance.autoLevelCapping = levelIndex;
    instance.currentLevel = -1;
  }, [quality, levels]);

  useEffect(() => {
    function handleShortcuts(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (!stageRef.current?.contains(target)) return;
      if (
        target?.isContentEditable ||
        ["A", "INPUT", "SELECT", "TEXTAREA", "BUTTON"].includes(
          target?.tagName ?? "",
        )
      ) {
        return;
      }
      const video = videoRef.current;
      if (!video) return;

      if (event.code === "Space") {
        event.preventDefault();
        if (video.paused) void video.play();
        else video.pause();
      } else if (event.key.toLowerCase() === "f") {
        event.preventDefault();
        if (document.fullscreenElement) void document.exitFullscreen();
        else void stageRef.current?.requestFullscreen();
      } else if (event.key.toLowerCase() === "m") {
        video.muted = !video.muted;
        setIsMuted(video.muted);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        video.currentTime = Math.max(0, video.currentTime - 10);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        video.currentTime = Math.min(video.duration || Infinity, video.currentTime + 10);
      }
    }

    window.addEventListener("keydown", handleShortcuts);
    return () => window.removeEventListener("keydown", handleShortcuts);
  }, []);

  async function togglePlayback() {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      try {
        await video.play();
      } catch {
        setErrorMessage("Playback could not start. Tap play to try again.");
      }
    } else {
      video.pause();
    }
  }

  function setPlaybackSpeed(value: string) {
    const nextSpeed = Number(value);
    setSpeed(nextSpeed);
    if (videoRef.current) videoRef.current.playbackRate = nextSpeed;
  }

  function seekTo(value: string) {
    const nextTime = Number(value);
    if (videoRef.current) videoRef.current.currentTime = nextTime;
    setCurrentTime(nextTime);
  }

  const qualityOptions = [
    { value: "auto", label: "Auto" },
    { value: "360", label: "360p · Data saver" },
    { value: "480", label: "480p · Data saver" },
    ...Array.from(new Set(levels.map((level) => level.height)))
      .filter((height) => height > 480)
      .sort((a, b) => a - b)
      .map((height) => ({ value: String(height), label: `${height}p` })),
  ];

  return (
    <section
      ref={stageRef}
      tabIndex={0}
      className="video-stage relative overflow-hidden rounded-2xl border border-white/10 bg-black"
      aria-label={`Video player: ${title}`}
    >
      <video
        ref={videoRef}
        playsInline
        preload="none"
        poster={poster}
        className="aspect-video max-h-[75vh] w-full bg-black object-contain"
        aria-label={title}
      />
      {(isLoading || !hasLoadedProgress) && !errorMessage && (
        <div className="absolute inset-0 grid place-items-center bg-black/35">
          <span className="h-8 w-8 animate-spin rounded-full border-2 border-white/25 border-t-[#c9f36a]" />
          <span className="sr-only">Loading film</span>
        </div>
      )}
      {errorMessage && (
        <div
          role="alert"
          className="absolute inset-0 grid place-items-center bg-black/80 p-6 text-center"
        >
          <div>
            <p className="font-semibold text-white">Unable to play this film</p>
            <p className="mt-2 text-sm text-zinc-300">{errorMessage}</p>
          </div>
        </div>
      )}
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/60 to-transparent px-3 pb-3 pt-12 sm:px-5 sm:pb-4">
        <label className="sr-only" htmlFor={`seek-${videoId}`}>
          Seek through film
        </label>
        <input
          id={`seek-${videoId}`}
          type="range"
          min={0}
          max={mediaDuration || 1}
          step={1}
          value={Math.min(currentTime, mediaDuration || currentTime)}
          onChange={(event) => seekTo(event.target.value)}
          className="range-accent mb-2 block h-1 w-full cursor-pointer"
        />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-white">
          <button
            type="button"
            onClick={() => void togglePlayback()}
            disabled={isLoading || !hasLoadedProgress || Boolean(errorMessage)}
            aria-label={isPlaying ? "Pause film" : "Play film"}
            className="min-w-8 text-base disabled:cursor-wait disabled:opacity-50"
          >
            {isPlaying ? "Ⅱ" : "▶"}
          </button>
          <span className="tabular-nums text-zinc-300">
            {formatTime(currentTime)} / {formatTime(mediaDuration)}
          </span>
          <span className="flex-1" />
          <label className="flex items-center gap-1.5">
            <span className="sr-only">Playback quality</span>
            <select
              value={quality}
              onChange={(event) => setQuality(event.target.value)}
              disabled={!canSelectQuality}
              className="max-w-36 rounded bg-black/45 px-2 py-1.5 text-xs outline-none focus:ring-1 focus:ring-[#c9f36a]"
              aria-label="Playback quality"
            >
              {qualityOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1.5">
            <span className="sr-only">Playback speed</span>
            <select
              value={speed}
              onChange={(event) => setPlaybackSpeed(event.target.value)}
              className="rounded bg-black/45 px-2 py-1.5 text-xs outline-none focus:ring-1 focus:ring-[#c9f36a]"
              aria-label="Playback speed"
            >
              {[0.5, 0.75, 1, 1.25, 1.5, 2].map((rate) => (
                <option key={rate} value={rate}>
                  {rate === 1 ? "1×" : `${rate}×`}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={() => {
              const video = videoRef.current;
              if (!video) return;
              video.muted = !video.muted;
              setIsMuted(video.muted);
            }}
            aria-label={isMuted ? "Unmute film" : "Mute film"}
            className="min-w-7"
          >
            {isMuted ? "×" : "◖"}
          </button>
          <button
            type="button"
            onClick={() => void stageRef.current?.requestFullscreen()}
            aria-label="Enter fullscreen"
            className="min-w-7 text-base"
          >
            ⛶
          </button>
        </div>
      </div>
      {progressError && (
        <p
          role="status"
          className="absolute left-3 top-3 rounded-lg bg-black/75 px-3 py-2 text-xs text-amber-200"
        >
          {progressError}
        </p>
      )}
      <p className="sr-only">
        Keyboard shortcuts: Space to play or pause, F for fullscreen, M to mute,
        and left or right arrow to seek ten seconds.
      </p>
    </section>
  );
}
