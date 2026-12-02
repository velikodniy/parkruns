# Parkrun Profile

[Static dashboard](https://parkruns.vlcdn.dev/) for parkrun results and D3.js visualizations.

> [!WARNING]
> This project uses an unofficial parkrun API and is not affiliated with parkrun Limited.

## Local development

Use the Node.js version in `.node-version`, then run:

```bash
npm ci
```

```bash
npm run dev      # Dev server (no env vars needed)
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

Run `npm run download`. Shell variables take precedence over `.env`. The dev
server and build do not require credentials.
