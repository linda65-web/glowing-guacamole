"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import type { VideoRow } from "@/types/database";

type VideoForm = {
  title: string;
  slug: string;
  description: string;
  category: string;
  durationSeconds: string;
  thumbnailUrl: string;
  streamAssetId: string;
  accessTier: "free" | "subscription" | "rental";
  rentalPriceCents: string;
  status: "draft" | "published";
};

type AdminStats = {
  active_subscribers: number;
  rentals_last_30_days: number;
  top_videos: { video_id: string; title: string; views: number }[];
};

const emptyForm: VideoForm = {
  title: "",
  slug: "",
  description: "",
  category: "Short films",
  durationSeconds: "",
  thumbnailUrl: "",
  streamAssetId: "",
  accessTier: "free",
  rentalPriceCents: "",
  status: "draft",
};

function toVideoForm(video: VideoRow): VideoForm {
  return {
    title: video.title,
    slug: video.slug,
    description: video.description ?? "",
    category: video.category,
    durationSeconds: String(video.duration_seconds ?? ""),
    thumbnailUrl: video.poster_url ?? "",
    streamAssetId: video.cloudflare_video_id ?? "",
    accessTier: video.access_tier,
    rentalPriceCents:
      video.rental_price_cents === null
        ? ""
        : String(video.rental_price_cents),
    status: video.status === "published" ? "published" : "draft",
  };
}

function toPayload(form: VideoForm) {
  return {
    ...form,
    title: form.title.trim(),
    slug: form.slug.trim(),
    category: form.category.trim(),
    durationSeconds: Number(form.durationSeconds),
    thumbnailUrl: form.thumbnailUrl.trim() || null,
    streamAssetId: form.streamAssetId.trim(),
    rentalPriceCents:
      form.accessTier === "rental" ? Number(form.rentalPriceCents) : null,
  };
}

function formatCurrency(cents: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(cents / 100);
}

function formatDuration(seconds: number | null) {
  if (!seconds) return "—";
  const minutes = Math.round(seconds / 60);
  return `${minutes} min`;
}

function uploadTusFile(
  uploadUrl: string,
  file: File,
  onProgress: (progress: number) => void,
) {
  return new Promise<void>((resolve, reject) => {
    const bytes = new TextEncoder().encode(file.name);
    const metadata = btoa(String.fromCharCode(...bytes));
    const create = new XMLHttpRequest();
    create.open("POST", uploadUrl);
    create.setRequestHeader("Tus-Resumable", "1.0.0");
    create.setRequestHeader("Upload-Length", String(file.size));
    create.setRequestHeader("Upload-Metadata", `name ${metadata}`);
    create.onload = () => {
      if (create.status < 200 || create.status >= 300) {
        reject(new Error("Could not start the large-file upload."));
        return;
      }
      const location = create.getResponseHeader("Location");
      if (!location) {
        reject(new Error("The video host did not return an upload location."));
        return;
      }
      const patchUrl = new URL(location, uploadUrl);
      if (
        patchUrl.protocol !== "https:" ||
        !/(^|\.)cloudflarestream\.com$|(^|\.)videodelivery\.net$/.test(
          patchUrl.hostname,
        )
      ) {
        reject(new Error("The video host returned an invalid upload location."));
        return;
      }

      const chunkSize = 50 * 1024 * 1024;
      let offset = 0;
      const sendChunk = () => {
        const patch = new XMLHttpRequest();
        patch.open("PATCH", patchUrl.toString());
        patch.setRequestHeader("Tus-Resumable", "1.0.0");
        patch.setRequestHeader("Upload-Offset", String(offset));
        patch.setRequestHeader("Content-Type", "application/offset+octet-stream");
        patch.upload.onprogress = (event) => {
          if (event.lengthComputable) {
            onProgress(Math.round(((offset + event.loaded) / file.size) * 100));
          }
        };
        patch.onload = () => {
          if (patch.status < 200 || patch.status >= 300) {
            reject(new Error("The video host rejected an upload chunk."));
            return;
          }
          const nextOffset = Number(patch.getResponseHeader("Upload-Offset"));
          if (!Number.isInteger(nextOffset) || nextOffset <= offset) {
            reject(new Error("The upload offset was invalid."));
            return;
          }
          offset = nextOffset;
          onProgress(Math.min(100, Math.round((offset / file.size) * 100)));
          if (offset >= file.size) resolve();
          else sendChunk();
        };
        patch.onerror = () => reject(new Error("The video upload was interrupted."));
        patch.send(file.slice(offset, Math.min(offset + chunkSize, file.size)));
      };
      sendChunk();
    };
    create.onerror = () => reject(new Error("Could not connect to the video host."));
    create.send();
  });
}

function uploadSmallFile(
  uploadUrl: string,
  file: File,
  onProgress: (progress: number) => void,
) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", uploadUrl);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new Error("The video host rejected the upload."));
      } else {
        resolve();
      }
    };
    xhr.onerror = () => reject(new Error("The video upload was interrupted."));
    const formData = new FormData();
    formData.append("file", file);
    xhr.send(formData);
  });
}

export function AdminVideoManager({
  initialVideos,
  stats,
}: {
  initialVideos: VideoRow[];
  stats: AdminStats;
}) {
  const [videos, setVideos] = useState(initialVideos);
  const [form, setForm] = useState<VideoForm>(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);

  function setField<Key extends keyof VideoForm>(key: Key, value: VideoForm[Key]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submitVideo(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsSaving(true);
    setMessage("");
    setErrorMessage("");
    try {
      const response = await fetch(
        editingId ? `/api/admin/videos/${editingId}` : "/api/admin/videos",
        {
          method: editingId ? "PUT" : "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(toPayload(form)),
        },
      );
      const result = (await response.json()) as {
        error?: string;
        video?: VideoRow;
      };
      if (!response.ok || !result.video) {
        throw new Error(result.error ?? "Could not save this video.");
      }
      setVideos((current) =>
        editingId
          ? current.map((video) =>
              video.id === editingId ? result.video! : video,
            )
          : [result.video!, ...current],
      );
      setMessage(editingId ? "Video changes saved." : "Video added.");
      setForm(emptyForm);
      setEditingId(null);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Could not save this video.",
      );
    } finally {
      setIsSaving(false);
    }
  }

  async function togglePublished(video: VideoRow) {
    const response = await fetch(`/api/admin/videos/${video.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(
        toPayload({
          ...toVideoForm(video),
          status: video.status === "published" ? "draft" : "published",
        }),
      ),
    });
    const result = (await response.json()) as {
      error?: string;
      video?: VideoRow;
    };
    if (!response.ok || !result.video) {
      throw new Error(result.error ?? "Could not change publish status.");
    }
    setVideos((current) =>
      current.map((item) => (item.id === video.id ? result.video! : item)),
    );
  }

  async function deleteVideo(video: VideoRow) {
    if (!window.confirm(`Delete “${video.title}”? This cannot be undone.`)) return;
    setErrorMessage("");
    try {
      const response = await fetch(`/api/admin/videos/${video.id}`, {
        method: "DELETE",
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Could not delete video.");
      setVideos((current) => current.filter((item) => item.id !== video.id));
      if (editingId === video.id) {
        setEditingId(null);
        setForm(emptyForm);
      }
      setMessage("Video deleted.");
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Could not delete video.",
      );
    }
  }

  async function getUploadUrl(file: File) {
    setUploadProgress(0);
    setErrorMessage("");
    try {
      const response = await fetch("/api/admin/direct-upload", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          filename: file.name,
          fileSize: file.size,
          durationSeconds: Number(form.durationSeconds),
          accessTier: form.accessTier,
          contentType: file.type,
        }),
      });
      const result = (await response.json()) as {
        error?: string;
        uploadUrl?: string;
        assetId?: string;
      };
      if (!response.ok || !result.uploadUrl || !result.assetId) {
        throw new Error(result.error ?? "Could not prepare direct upload.");
      }

      const onProgress = (progress: number) => setUploadProgress(progress);
      if (file.size > 200 * 1024 * 1024) {
        await uploadTusFile(result.uploadUrl, file, onProgress);
      } else {
        await uploadSmallFile(result.uploadUrl, file, onProgress);
      }
      setField("streamAssetId", result.assetId);
      setMessage("Upload complete. Save the video to attach this asset.");
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Direct upload failed.",
      );
      setUploadProgress(null);
    }
  }

  return (
    <main className="min-h-screen bg-[#090a0d] text-zinc-100">
      <header className="mx-auto flex max-w-7xl items-center justify-between px-5 py-5 sm:px-8">
        <Link href="/" className="text-xl font-black tracking-[-0.06em]">
          FRAME<span className="text-[#c9f36a]">.</span>
          <span className="ml-3 text-xs font-medium tracking-normal text-zinc-500">
            Studio
          </span>
        </Link>
        <Link
          href="/"
          className="rounded-full border border-white/15 px-4 py-2 text-sm text-zinc-300 transition hover:border-white/40 hover:text-white"
        >
          View catalog
        </Link>
      </header>

      <div className="mx-auto max-w-7xl px-5 pb-20 sm:px-8">
        <div className="mb-8">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#c9f36a]">
            Admin studio
          </p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">
            Your collection, in focus.
          </h1>
          <p className="mt-2 text-sm text-zinc-500">
            Manage films, uploads, and audience activity.
          </p>
        </div>

        <section
          aria-label="Platform statistics"
          className="mb-8 grid gap-3 sm:grid-cols-3"
        >
          {[
            {
              label: "Active subscribers",
              value: stats.active_subscribers.toLocaleString(),
              detail: "Active or in trial",
            },
            {
              label: "Rentals · 30 days",
              value: stats.rentals_last_30_days.toLocaleString(),
              detail: "Completed rentals",
            },
            {
              label: "Top 5 video plays",
              value: stats.top_videos
                .reduce((total, video) => total + video.views, 0)
                .toLocaleString(),
              detail: "Combined plays across favorites",
            },
          ].map((stat) => (
            <article
              key={stat.label}
              className="rounded-2xl border border-white/10 bg-white/[0.025] p-5"
            >
              <p className="text-xs font-medium text-zinc-500">{stat.label}</p>
              <p className="mt-3 text-3xl font-semibold tabular-nums">
                {stat.value}
              </p>
              <p className="mt-1 text-xs text-zinc-600">{stat.detail}</p>
            </article>
          ))}
        </section>

        <section className="mb-8 rounded-2xl border border-white/10 bg-white/[0.025] p-5 sm:p-7">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-zinc-500">
                Audience favorites
              </p>
              <h2 className="mt-1 text-xl font-semibold">Most watched</h2>
            </div>
            <span className="text-xs text-zinc-600">
              Daily unique plays from signed-in viewers
            </span>
          </div>
          {stats.top_videos.length ? (
            <ol className="divide-y divide-white/[0.07]">
              {stats.top_videos.map((video, index) => (
                <li
                  key={video.video_id}
                  className="flex items-center gap-4 py-3"
                >
                  <span className="w-6 text-sm tabular-nums text-zinc-600">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">
                    {video.title}
                  </span>
                  <span className="text-xs tabular-nums text-zinc-500">
                    {video.views.toLocaleString()} plays
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="py-5 text-sm text-zinc-500">
              Watch stats appear here once viewers start a film.
            </p>
          )}
        </section>

        <div className="grid items-start gap-8 xl:grid-cols-[minmax(0,1fr)_360px]">
          <section className="order-2 min-w-0 xl:order-1">
            <div className="mb-4 flex items-end justify-between gap-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.18em] text-zinc-500">
                  Library
                </p>
                <h2 className="mt-1 text-xl font-semibold">Videos</h2>
              </div>
              <span className="text-xs text-zinc-500">{videos.length} total</span>
            </div>
            <div className="overflow-hidden rounded-2xl border border-white/10">
              {videos.length ? (
                <ul className="divide-y divide-white/[0.07]">
                  {videos.map((video) => (
                    <li
                      key={video.id}
                      className="flex flex-wrap items-center gap-3 bg-white/[0.02] px-4 py-4 sm:px-5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="truncate text-sm font-semibold">
                            {video.title}
                          </h3>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              video.status === "published"
                                ? "bg-[#c9f36a]/10 text-[#c9f36a]"
                                : "bg-white/[0.07] text-zinc-400"
                            }`}
                          >
                            {video.status}
                          </span>
                        </div>
                        <p className="mt-1 truncate text-xs text-zinc-600">
                          /{video.slug} · {video.category} ·{" "}
                          {video.access_tier === "rental"
                            ? `${formatCurrency(video.rental_price_cents ?? 0)} rental`
                            : video.access_tier}
                          {" · "}
                          {formatDuration(video.duration_seconds)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(video.id);
                            setForm(toVideoForm(video));
                            setMessage("");
                            setErrorMessage("");
                          }}
                          className="rounded-lg border border-white/10 px-3 py-2 text-xs text-zinc-300 transition hover:border-white/30 hover:text-white"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void togglePublished(video).catch((error: unknown) =>
                              setErrorMessage(
                                error instanceof Error
                                  ? error.message
                                  : "Could not change publish status.",
                              ),
                            );
                          }}
                          className="rounded-lg border border-white/10 px-3 py-2 text-xs text-zinc-300 transition hover:border-white/30 hover:text-white"
                        >
                          {video.status === "published" ? "Unpublish" : "Publish"}
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteVideo(video)}
                          className="rounded-lg border border-red-400/20 px-3 py-2 text-xs text-red-300 transition hover:border-red-400/50 hover:bg-red-400/10"
                        >
                          Delete
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="px-5 py-12 text-center text-sm text-zinc-500">
                  Your library is ready for its first film.
                </p>
              )}
            </div>
          </section>

          <section className="order-1 rounded-2xl border border-white/10 bg-white/[0.025] p-5 xl:order-2">
            <div className="mb-5">
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#c9f36a]">
                {editingId ? "Edit video" : "New release"}
              </p>
              <h2 className="mt-1 text-xl font-semibold">
                {editingId ? "Update details" : "Add a video"}
              </h2>
            </div>
            <form onSubmit={submitVideo} className="space-y-4">
              <label className="block text-xs font-medium text-zinc-400">
                Title
                <input
                  required
                  maxLength={160}
                  value={form.title}
                  onChange={(event) => setField("title", event.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2.5 text-sm text-white outline-none focus:border-[#c9f36a]/60"
                />
              </label>
              <label className="block text-xs font-medium text-zinc-400">
                Slug
                <input
                  required
                  pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
                  value={form.slug}
                  onChange={(event) =>
                    setField(
                      "slug",
                      event.target.value.toLowerCase().replace(/\s+/g, "-"),
                    )
                  }
                  className="mt-1.5 w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2.5 text-sm text-white outline-none focus:border-[#c9f36a]/60"
                />
              </label>
              <label className="block text-xs font-medium text-zinc-400">
                Description
                <textarea
                  rows={3}
                  maxLength={10000}
                  value={form.description}
                  onChange={(event) =>
                    setField("description", event.target.value)
                  }
                  className="mt-1.5 w-full resize-y rounded-lg border border-white/10 bg-black/20 px-3 py-2.5 text-sm text-white outline-none focus:border-[#c9f36a]/60"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block text-xs font-medium text-zinc-400">
                  Category
                  <input
                    required
                    maxLength={80}
                    value={form.category}
                    onChange={(event) =>
                      setField("category", event.target.value)
                    }
                    className="mt-1.5 w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2.5 text-sm text-white outline-none focus:border-[#c9f36a]/60"
                  />
                </label>
                <label className="block text-xs font-medium text-zinc-400">
                  Duration · seconds
                  <input
                    required
                    type="number"
                    min={1}
                    max={21600}
                    value={form.durationSeconds}
                    onChange={(event) =>
                      setField("durationSeconds", event.target.value)
                    }
                    className="mt-1.5 w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2.5 text-sm text-white outline-none focus:border-[#c9f36a]/60"
                  />
                </label>
              </div>
              <label className="block text-xs font-medium text-zinc-400">
                Thumbnail URL
                <input
                  type="url"
                  value={form.thumbnailUrl}
                  onChange={(event) =>
                    setField("thumbnailUrl", event.target.value)
                  }
                  placeholder="https://…"
                  className="mt-1.5 w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2.5 text-sm text-white outline-none focus:border-[#c9f36a]/60"
                />
              </label>
              <label className="block text-xs font-medium text-zinc-400">
                Stream asset ID
                <input
                  required
                  pattern="[A-Za-z0-9_-]{8,128}"
                  value={form.streamAssetId}
                  onChange={(event) =>
                    setField("streamAssetId", event.target.value.trim())
                  }
                  className="mt-1.5 w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2.5 text-sm text-white outline-none focus:border-[#c9f36a]/60"
                />
              </label>
              <div className="rounded-xl border border-dashed border-white/15 p-3">
                <label className="block text-xs font-medium text-zinc-400">
                  Upload directly to Cloudflare Stream
                  <input
                    type="file"
                    accept="video/*"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) void getUploadUrl(file);
                      event.currentTarget.value = "";
                    }}
                    className="mt-2 block w-full text-xs text-zinc-500 file:mr-3 file:rounded-full file:border-0 file:bg-white/10 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-white hover:file:bg-white/15"
                  />
                </label>
                {uploadProgress !== null && (
                  <div className="mt-3">
                    <div className="mb-1 flex justify-between text-[10px] text-zinc-500">
                      <span>
                        {uploadProgress === 100
                          ? "Upload complete"
                          : "Uploading securely to Cloudflare"}
                      </span>
                      <span>{uploadProgress}%</span>
                    </div>
                    <progress
                      value={uploadProgress}
                      max={100}
                      className="h-1.5 w-full accent-[#c9f36a]"
                    />
                  </div>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="block text-xs font-medium text-zinc-400">
                  Access tier
                  <select
                    value={form.accessTier}
                    onChange={(event) =>
                      setField(
                        "accessTier",
                        event.target.value as VideoForm["accessTier"],
                      )
                    }
                    className="mt-1.5 w-full rounded-lg border border-white/10 bg-[#15171c] px-3 py-2.5 text-sm text-white outline-none focus:border-[#c9f36a]/60"
                  >
                    <option value="free">Free</option>
                    <option value="subscription">Subscription</option>
                    <option value="rental">Rental</option>
                  </select>
                </label>
                {form.accessTier === "rental" && (
                  <label className="block text-xs font-medium text-zinc-400">
                    Rental price · cents
                    <input
                      required
                      type="number"
                      min={0}
                      max={1000000}
                      step={1}
                      value={form.rentalPriceCents}
                      onChange={(event) =>
                        setField("rentalPriceCents", event.target.value)
                      }
                      className="mt-1.5 w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2.5 text-sm text-white outline-none focus:border-[#c9f36a]/60"
                    />
                  </label>
                )}
              </div>
              <label className="flex items-center gap-2 text-xs text-zinc-400">
                <input
                  type="checkbox"
                  checked={form.status === "published"}
                  onChange={(event) =>
                    setField(
                      "status",
                      event.target.checked ? "published" : "draft",
                    )
                  }
                  className="accent-[#c9f36a]"
                />
                Publish in catalog
              </label>
              {message && (
                <p role="status" className="text-xs text-[#c9f36a]">
                  {message}
                </p>
              )}
              {errorMessage && (
                <p role="alert" className="text-xs text-red-300">
                  {errorMessage}
                </p>
              )}
              <div className="flex gap-2 pt-1">
                <button
                  type="submit"
                  disabled={isSaving}
                  className="flex-1 rounded-full bg-[#c9f36a] px-4 py-2.5 text-sm font-bold text-[#10120b] transition hover:bg-[#d8ff80] disabled:cursor-wait disabled:opacity-50"
                >
                  {isSaving
                    ? "Saving…"
                    : editingId
                      ? "Save changes"
                      : "Add video"}
                </button>
                {editingId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(null);
                      setForm(emptyForm);
                    }}
                    className="rounded-full border border-white/15 px-4 py-2.5 text-sm text-zinc-300"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </form>
          </section>
        </div>
      </div>
    </main>
  );
}
