import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vitest/config";
import { loadEnv } from "vite";
import { assertProductionBuild, assertCurriculumBuild } from "./tools/build-configuration";
import react from "@vitejs/plugin-react";

function staticPwa(): Plugin {
  let outputDirectory = "dist";
  return {
    name: "chai-static-pwa",
    apply: "build",
    configResolved(config) {
      outputDirectory = resolve(config.root, config.build.outDir);
    },
    async writeBundle(_options, bundle) {
      const shellAssets = new Set<string>();
      const includedChunks = new Set<string>();
      const includeChunk = (fileName: string) => {
        if (includedChunks.has(fileName)) return;
        includedChunks.add(fileName);
        const output = bundle[fileName];
        if (!output || output.type !== "chunk") return;
        shellAssets.add(fileName);
        const metadata = (output as typeof output & { viteMetadata?: { importedCss?: Set<string>; importedAssets?: Set<string> } }).viteMetadata;
        for (const file of metadata?.importedCss ?? []) shellAssets.add(file);
        for (const file of metadata?.importedAssets ?? []) shellAssets.add(file);
        for (const imported of output.imports) includeChunk(imported);
      };
      for (const output of Object.values(bundle)) {
        if (output.type === "chunk" && output.isEntry) includeChunk(output.fileName);
      }
      // Entry-reachable assets are part of the app shell. Route-specific
      // dynamic chunks, styles, and images load only when that feature is visited.
      const brandFiles = (await readdir(resolve(outputDirectory, "brand")).catch(() => [] as string[]))
        .filter(file => /\.(?:svg|png|webp)$/.test(file)).sort().map(file => "brand/" + file);
      const brandDigest = createHash("sha256");
      for (const file of brandFiles) brandDigest.update("/" + file).update(await readFile(resolve(outputDirectory, file)));
      const brandHash = brandDigest.digest("hex");
      const assets = [...shellAssets, ...brandFiles, "index.html", "manifest.webmanifest"]
        .filter((file) => /\.(?:html|js|css|woff2|svg|png|jpe?g|webp|avif|webmanifest)$/.test(file) && file !== "sw.js")
        .map((file) => `/${file}`)
        .sort();
      const manifest = await readFile(resolve(outputDirectory, "manifest.webmanifest"), "utf8");
      const catalogue = await readFile(resolve(outputDirectory, "catalogue/universities-v1.json")).catch(() => null);
      const catalogueHash = catalogue ? createHash("sha256").update(catalogue).digest("hex") : null;
      const shell = [...new Set(assets)];
      const precache = JSON.stringify(shell);
      const cacheIdentity = JSON.stringify({ assets: shell, manifest, catalogueHash, brandHash });
      const cacheName = `chai-shell-${createHash("sha256").update(cacheIdentity).digest("hex").slice(0, 12)}`;
      const serviceWorker = `const CACHE = ${JSON.stringify(cacheName)};
const SHELL = ${precache};
const FALLBACK = "/index.html";
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith("chai-shell-") && key !== CACHE)
    .map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin ||
      url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/") ||
      url.pathname.startsWith("/media/")) return;
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(async () => {
      try { return (await (await caches.open(CACHE)).match(FALLBACK)) || Response.error(); }
      catch { return Response.error(); }
    }));
    return;
  }
  const publicCurriculum = [1,2,3,4].some(level => url.pathname === "/curriculum/v1/hsk-" + level + ".json");
  const publicCatalogue = url.pathname === "/catalogue/universities-v1.json";
  if (url.search || (!SHELL.includes(url.pathname) && !publicCurriculum && !publicCatalogue)) return;
  event.respondWith((async () => {
    let cache;
    try { cache = await caches.open(CACHE); const hit = await cache.match(url.pathname); if (hit) return hit; }
    catch { cache = null; }
    const response = await fetch(request);
    if (cache && (publicCurriculum || publicCatalogue) && response.status === 200 && response.type === "basic" &&
        !response.redirected && response.url === url.href &&
        (response.headers.get("content-type") || "").toLowerCase().includes("application/json")) {
      try { await cache.put(url.pathname, response.clone()); } catch { /* Cache is optional. */ }
    }
    return response;
  })());
});
`;
      await mkdir(outputDirectory, { recursive: true });
      await writeFile(resolve(outputDirectory, "sw.js"), serviceWorker, "utf8");
    },
  };
}

export default defineConfig(({ command, mode }) => {
  if (command === "build") {
    assertProductionBuild(command, mode, loadEnv(mode, process.cwd(), "VITE_"));
    assertCurriculumBuild(JSON.parse(readFileSync(resolve(process.cwd(), "src/features/learning/data/slm-lessons-public.json"), "utf8")));
  }
  return {
  plugins: [react(), staticPwa()],
  server: { headers: { "Referrer-Policy": "no-referrer" } },
  preview: { headers: { "Referrer-Policy": "no-referrer" } },
  test: {
    environment: "jsdom",
    include: ["tests/contracts/**/*.test.{ts,tsx}", "tests/security/**/*.test.{ts,tsx}", "tests/unit/**/*.test.{ts,tsx}"],
    setupFiles: ["./tests/contracts/setup.ts"],
    restoreMocks: true,
    clearMocks: true,
  },
  build: { sourcemap: false },
  };
});
