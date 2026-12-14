# AttendFlow — Static Attendance Tracking Base

A lightweight static HTML/CSS/JavaScript attendance tracking starter starting with `index.html`, connected to **Supabase** (Auth + Postgres with RLS) and ready for **Vercel** deployment.

## Structure

- `index.html` — Login & Create Account page (redirects to `dashboard.html` when signed in)
- `dashboard.html` — Protected Attendance Dashboard (Check-In / Check-Out, 30-day stats, history table)
- `css/styles.css` — Responsive styles with automatic light/dark mode
- `js/config.js` — Your `SUPABASE_URL` and `SUPABASE_ANON_KEY`
- `js/supabase-client.js` — Initializes the Supabase JS client
- `js/auth.js` — Sign-in, sign-up, and session redirect logic
- `js/dashboard.js` — Attendance Check-In, Check-Out, stats, and history logic
- `supabase/schema.sql` — Database tables (`profiles`, `attendance_records`) + Row Level Security policies
- `vercel.json` — Static Vercel configuration

## 1. Supabase Setup

1. Create a project at [supabase.com](https://supabase.com).
2. Open **SQL Editor** in your Supabase dashboard and run `supabase/schema.sql`.
3. Open **Project Settings → API** and copy your **Project URL** and **anon public key**.
4. Paste them into `js/config.js`.
5. In **Authentication → URL Configuration**, add your local URL and your Vercel URL (`https://your-app.vercel.app/**`) to **Redirect URLs**.

## 2. Run Locally

Serve the folder with any static server, for example:

```bash
npx serve .
```

Then open `http://localhost:3000`.

## 3. Deploy to Vercel

### Option A: Vercel Dashboard
1. Push this repository to GitHub/GitLab/Bitbucket.
2. Import the repository at [vercel.com/new](https://vercel.com/new) (Framework Preset: **Other** / static).
3. Click **Deploy**.

### Option B: Vercel CLI
```bash
npm i -g vercel
vercel --prod
```
