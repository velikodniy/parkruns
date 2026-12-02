import { defineConfig } from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";
import { readProfileAsset } from "./scripts/profile-asset.ts";
import { THEME_STORAGE_KEY } from "./src/theme.ts";

const themeInitScript = `
(function() {
  var scheme = 'dark';
  try {
    var stored = localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});
    if (stored === 'light' || stored === 'dark') scheme = stored;
    if (stored === 'auto') {
      scheme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
  } catch (_e) {
    // ignore
  }
  document.documentElement.setAttribute('data-mantine-color-scheme', scheme);
})();
`;

const profile = readProfileAsset("public/data.json");
if (!profile) {
  throw new Error(
    "Missing or invalid public/data.json. Run npm run download or supply a valid profile before starting the dashboard.",
  );
}
const athleteName = profile.athlete.fullName;

const pageTitle = athleteName
  ? `${athleteName} — Parkrun Profile`
  : "Parkrun Profile";

export default defineConfig({
  plugins: [pluginReact()],
  source: {
    entry: {
      index: "./src/index.tsx",
    },
  },
  output: {
    assetPrefix: "./",
  },
  html: {
    title: pageTitle,
    meta: {
      description:
        "Track your parkrun results, statistics, and personal records",
      robots: "index, follow",
      "og:title": {
        property: "og:title",
        content: pageTitle,
      },
      "og:description": {
        property: "og:description",
        content: "Track your parkrun results, statistics, and personal records",
      },
      "og:type": {
        property: "og:type",
        content: "website",
      },
      "og:site_name": {
        property: "og:site_name",
        content: "Parkrun Profile",
      },
      "twitter:card": {
        name: "twitter:card",
        content: "summary",
      },
      "twitter:title": {
        name: "twitter:title",
        content: pageTitle,
      },
      "twitter:description": {
        name: "twitter:description",
        content: "Track your parkrun results, statistics, and personal records",
      },
    },
    tags: [
      {
        tag: "script",
        children: themeInitScript,
        head: true,
        append: false,
      },
    ],
  },
});
