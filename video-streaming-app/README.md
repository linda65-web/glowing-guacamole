# Indie Film Streaming

Lightweight indie short-film streaming service built with Next.js App Router,
TypeScript, Tailwind CSS, Supabase, and Cloudflare Stream.

## Folder structure

```text
video-streaming-app/
├── .env.example
├── .eslintrc.json
├── .gitignore
├── middleware.ts
├── next.config.ts
├── next-env.d.ts
├── package-lock.json
├── package.json
├── postcss.config.mjs
├── README.md
├── tsconfig.json
├── supabase/
│   └── schema.sql
└── src/
    ├── app/
    │   ├── api/videos/[id]/playback/route.ts
    │   ├── api/videos/[id]/progress/route.ts
    │   ├── api/videos/[id]/view/route.ts
    │   ├── api/admin/direct-upload/route.ts
    │   ├── api/admin/videos/route.ts
    │   ├── api/admin/videos/[id]/route.ts
    │   ├── account/              # Reserved
    │   ├── globals.css
    │   ├── layout.tsx
    │   ├── page.tsx                 # /
    │   ├── pricing/              # Reserved
    │   ├── admin/page.tsx
    │   ├── watch/
    │   │   └── [slug]/
    │   │       └── page.tsx
    ├── components/
    │   ├── catalog-browser.tsx
    │   ├── admin-video-manager.tsx
    │   └── video-player.tsx
    ├── lib/
    │   └── supabase/
    │       ├── admin.ts
    │       └── server.ts
    └── types/
        └── database.ts
```

Implemented routes are `/`, `/watch/[slug]`, and `/admin`. The account and
pricing routes are reserved for later work.

## Database schema

Apply [`supabase/schema.sql`](supabase/schema.sql) to a Supabase project. It
defines `videos`, `profiles`, `subscriptions`, and `purchases`, plus
`saved_videos`, `video_progress`, and `video_views`. `videos` stores free,
subscription, and rental access tiers, rental prices, category, and preview
metadata. Cloudflare Stream IDs remain server-only at the database API level;
the playback route checks entitlement and issues a signed playback token for
restricted titles. Admin access is checked from the authenticated user's
`profiles.role` in page and API handlers and again by video-table RLS policies.

For a database that already has the schema, apply the SQL files in
[`supabase/migrations`](supabase/migrations) in order before deploying updates.

No billing provider or webhook is configured yet. Subscription and rental rows
must be written by a trusted billing integration; failed-renewal grace periods,
cancellation timing, and rental purchase expiry are not automated.

## Environment

Copy [`.env.example`](.env.example) to `.env.local` and fill in the values from
your Supabase and Cloudflare dashboards. Keep the Supabase service-role key and
Cloudflare API token server-side; never expose them through `NEXT_PUBLIC_*`.

## Stack

- Next.js App Router with TypeScript
- Tailwind CSS via PostCSS
- Supabase Auth and Postgres
- Cloudflare Stream HLS playback, lazily initialized when the player nears view
- HLS.js quality caps, 360p/480p data-saver choices, and playback speed controls
- Signed-in resume state in Postgres; guest resume state in local storage
- Accessible keyboard shortcuts: Space, F, M, and left/right seek
- Admin video CRUD, publishing controls, role-restricted metrics, and direct
  Cloudflare Stream uploads (TUS chunks for files over 200 MiB). View stats
  count one play per signed-in viewer, video, and day.

Run `npm install`, copy `.env.example` to `.env.local`, configure the Supabase
and Cloudflare settings, apply `supabase/schema.sql`, and then run `npm run dev`.
