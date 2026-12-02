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
profile to `public/data.json`. For local checks without credentials, use the
synthetic fixture:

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

Run `npm run download` to write `public/data.json`. Shell variables take
precedence over `.env`. Only the downloader needs parkrun credentials. The
browser reads the generated profile, which is public on the deployed site.
Keep credentials out of the profile and the `public/` directory.

## Publishing

Cloudflare Pages runs `npm run build:cloudflare` to download a fresh profile and
build the site. To download, build, and deploy from the current checkout, run
`npm run publish:dist`. To upload an already built site, run `npm run deploy:assets`.
Both the hosted build and the direct upload require a valid `dist/data.json`.
