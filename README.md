# Parkrun Profile

Static dashboard displaying parkrun results with D3.js visualizations.
Production target: <https://parkruns.vlcdn.dev/> on Cloudflare Pages Free.

> [!WARNING]
> This project uses an unofficial, reverse-engineered parkrun API. It is NOT
> affiliated with, endorsed by, or connected to parkrun Limited. Use at your own
> risk.

## Local Development

Use fnm to select Node.js from `.node-version`. On macOS, install fnm with
`brew install fnm` if needed. In zsh, initialize fnm for the current shell, then
run the setup from the repository root:

```bash
eval "$(fnm env --shell zsh)"
fnm install
fnm use
npm ci
```

The pinned toolchain is Node.js 26.14.0 with its bundled npm 11.21.3.
For other shells, see the [fnm setup instructions](https://github.com/Schniz/fnm#shell-setup).

```bash
npm run dev      # Dev server (no env vars needed)
npm run build    # Build static site (no env vars needed)
npm run download # Fetch data (requires env vars below)
npm run verify   # Check formatting, lint, types and tests
```

### Fetching Data

Create a `.env` file (gitignored):

```env
PARKRUN_ATHLETE_ID=Axxxxx
PARKRUN_PASSWORD=xxx
PARKRUN_CLIENT_ID=xxx
PARKRUN_CLIENT_SECRET=xxx
```

Run `npm run download` from the repository root. It loads `.env` if present.
Inherited environment variables take precedence, even if empty. Use literal
values in `.env`: Node does not expand `${VAR}`. Export the resolved value or
write it as a literal.

## Publishing

Cloudflare Pages builds `main` on push. A separate Worker posts to a private
Pages deploy hook every Saturday at 12:00 UTC. Hook success means Pages accepted
the build, not that the new site is live. GitHub Actions checks the code.

For a late result or a failed automatic build, wait until any hosted build has
finished. From the repository root, after the local setup and with the `.env`
above, log in with `npm run wrangler -- login`, then run:

```bash
npm run publish:dist
```

This downloads, builds and uploads directly from the laptop. It does not trigger
a hosted build or need a KV token. A failed download or build stops the upload,
even if `dist/` already exists.

To prepare `dist/` without uploading, run `npm run dist`. Do not use `npm publish`.

### Switch an existing Pages project to Node.js

1. Wait for active builds to finish. Schedule the switch away from Saturday at
   12:00 UTC.
2. Coordinate the merge with changing the Pages build command to
   `npm ci --include=dev && npm run build:cloudflare`. Keep
   `SKIP_DEPENDENCY_INSTALL=1`, the repository root as the build root, and
   `dist` as the output directory. Remove the old `NODE_VERSION=24` override so
   Pages uses `.node-version`. Do not change DNS, secrets, or KV, and do not
   redeploy the scheduler.

   If the Pages installer does not yet recognize Node.js 26.14.0, set
   `NODE_BUILD_DEFINITIONS=/opt/buildhome/repo/.cloudflare/node-build` in the
   production environment. The checked-in definition uses the official Node
   release archive and checksum.

3. Avoid running either build command against the wrong revision. If the push
   and settings update race, retry the new revision after both are in place.
4. In Pages deployments, check the first build log for Node.js 26.14.0, one
   `npm ci` and a successful `build:cloudflare`. Verify HTTPS at
   <https://parkruns.vlcdn.dev/>, `/data.json`, `/robots.txt`, `/sitemap.xml` and
   an unknown path. Confirm the latest run and dashboard update time match the
   data. Use the Pages deployment status, not the deploy hook response.

To roll back, keep or restore the last good Pages deployment. Restore the
previous build settings and source revision together before rebuilding. Do not
roll back or reseed KV.

### One-time production setup

1. Use the Cloudflare Free account that will host the site. Run
   `npm run wrangler -- login` and confirm the account with
   `npm run wrangler -- whoami`. **Keep the current nameservers and the
   Deno CNAME in place** while setting up and testing Pages.
2. Create or reuse the private **classic KV** namespace `parkruns-build-cache`
   in that account
   (`npm run wrangler -- kv namespace create parkruns-build-cache`).
   Set `BUILD_CACHE_NAMESPACE_ID` to its ID. List its remote keys first:

   ```bash
   npm run wrangler -- kv key list --namespace-id "$BUILD_CACHE_NAMESPACE_ID" --remote
   ```

   For **each missing key only**, set `filename` to `regions.json` or
   `weather.json` and seed it from the corresponding valid laptop cache:

   ```bash
   npm run wrangler -- kv key put "$filename" --namespace-id "$BUILD_CACHE_NAMESPACE_ID" --remote --path ".cache/$filename"
   ```

   Keep both raw JSON objects without TTL. Never replace a newer hosted cache
   with an older laptop copy. If a seed is missing locally, recover it from the
   publishing machine or the previous GitHub Actions `.cache` archive. As a last
   resort, use the live `data.json`: for GB-refining runs with coordinates and
   an `isGbRegion` result, store the region under `getRegionKey`; for runs with
   coordinates and validated weather, store the weather under
   `getWeatherKey(coordinates, eventDate)`. Do not seed `gb` or null. Stop if
   historical regions cannot be recovered.

3. Create a **Git-integrated** Pages project named `parkruns`, connected to
   `velikodniy/parkruns`. Do not create a Direct Upload project: it cannot later
   connect to Git. Use `main` for production, no preview branch builds, the
   repository root as the build root, and `dist` as the output directory. Build
   command:

   ```sh
   npm ci --include=dev && npm run build:cloudflare
   ```

   Leave `NODE_VERSION` unset so Pages uses `.node-version`. Set
   `SKIP_DEPENDENCY_INSTALL=1`, `CLOUDFLARE_ACCOUNT_ID` and
   `BUILD_CACHE_NAMESPACE_ID` in the production environment. Add the four
   `PARKRUN_*` credentials and `BUILD_CACHE_API_TOKEN` as encrypted production
   secrets. Create the cache token in
   [Cloudflare API Tokens](https://dash.cloudflare.com/profile/api-tokens) with
   **Account → Workers KV Storage → Edit** on the target account. Store it in
   **Pages → parkruns → Settings → Variables and Secrets → Production**. Keep
   previews free of credentials. This site has no Pages Functions.

   Apply the `NODE_BUILD_DEFINITIONS` setting above if the Pages installer
   does not recognize the pinned version.

4. Run `npm run publish:dist` to upload to the production branch directly from the
   laptop. Check the dashboard, `/data.json`, `/robots.txt`, `/sitemap.xml` and
   an unknown path at <https://parkruns.pages.dev/>. Confirm the latest run and
   the visible update time match the data. Enable automatic production builds
   once the build secrets and repository are ready. If a push produces no Pages
   deployment, open
   [Installed GitHub Apps](https://github.com/settings/installations) and check
   **Cloudflare Workers & Pages → Configure → Repository access**. After adding
   the repository, verify the next push to `main` in Pages deployments. If a
   build starts but reports a missing variable, correct the production setting
   and retry that deployment.
5. In the Pages project's **Settings → Build**, add a deploy hook for `main`.
   Deploy the separate cron Worker and set its only secret at the prompt:

   ```sh
   npm run deploy:scheduler
   npm run wrangler -- secret put DEPLOY_HOOK_URL --config worker/wrangler.jsonc
   ```

   The Worker has no public route. Keep the hook URL out of Git, command
   arguments and logs. Verify both a real `main` push and a hook-triggered build
   in Pages deployments. Check `0 12 * * SAT` in the scheduler's triggers. Only
   Saturday's logs can establish that the timer actually fired.

6. After verifying the Pages site, add `parkruns.vlcdn.dev` under the Pages
   project's **Custom domains**. At the existing DNS provider change **only**
   the `parkruns` CNAME from `alias.deno.net` to `parkruns.pages.dev`. Do not
   change nameservers or remove the Deno app. Wait for the domain to become
   active, then verify HTTPS and the same profile at the custom hostname.

### Cache operation

The laptop keeps `.cache/regions.json` and `.cache/weather.json`. Hosted builds
restore both files from KV and save only changed files, including completed
cache updates from a failed download. A missing or unreadable seed fails the
build before download. A failed cache save prevents deployment. Only `dist/` is
published as static assets.

These are independent caches for occasional misses, not a distributed history
backfill. Do not split a cold rebuild across publishers; follow the
[Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/).
