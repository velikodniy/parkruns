# Parkrun Profile

[Static dashboard](https://parkruns.vlcdn.dev/) for parkrun results and D3.js visualizations.

> [!WARNING]
> This project uses an unofficial parkrun API and is not affiliated with parkrun Limited.

## Local development

Use the Node.js version in `.node-version`, then run:

```bash
npm ci
```

A clean checkout does not include `public/data.json`. Before starting the dev
server or building the site, run `npm run download` (see below) or copy a saved
profile to `public/data.json`. The site publishes that file unchanged. Builds
reject extra fields, including fields inside athlete, run, and weather records.
For local checks without credentials, use the synthetic fixture:

```bash
cp scripts/fixtures/profile.json public/data.json
```

```bash
npm run dev      # Start the dev server
npm run build    # Build the static site
npm run verify   # Check formatting, lint, types, and tests
```

### Refresh data

Create a gitignored `.env` file in the repository root:

```env
PARKRUN_ATHLETE_ID=Axxxxx
PARKRUN_PASSWORD=xxx
PARKRUN_CLIENT_ID=xxx
PARKRUN_CLIENT_SECRET=xxx
```

Use a positive numeric athlete ID, with or without the `A` prefix. The
downloader checks all four settings before login. Shell variables take
precedence over `.env`. Run `npm run download` to write `public/data.json`.

Only the downloader needs parkrun credentials. The browser reads the
generated profile, which is public on the deployed site.
Keep credentials out of the profile and the `public/` directory.

## Publishing

Vercel releases `main` automatically. Production builds use a private Vercel
Blob cache. Each production build resolves up to 40 uncached UK locations
to keep the build within Vercel's time limit. Remaining locations show the
UK flag until a later build resolves them. A private schedule requests a
rebuild every Saturday in the 15-minute window starting at 12:00 UTC.

To request a manual rebuild, run `vercel schedules invoke refresh` from the
linked project with an authorized account.
