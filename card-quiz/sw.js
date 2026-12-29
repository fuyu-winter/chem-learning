// 化学カードクイズ Service Worker（PWA・オフライン起動用）
// 方針:
// - アプリシェル（HTML/CSS/JS/cards.json/カードイラスト等）だけをキャッシュする。
// - Supabase API・認証・RPC・Edge Function は絶対にキャッシュしない（network only）。
// - 正解入りデータ（questions.json）は公開ファイルに無く、ここでも対象にしない。
// - HTML/JS/CSS/JSON は network-first で、更新が古いまま残らないようにする。
//   オフライン時のみキャッシュへフォールバックする。
// - 画像（カードイラスト・アイコン）と公開ライブラリ/フォントは
//   cache-first + 裏側更新（stale-while-revalidate）。
// 更新手順: アプリを更新したら CACHE_VERSION を上げること。
const CACHE_VERSION = "chem-card-quiz-pwa-v2-20261229";
const PRECACHE_URLS = [
  "./",
  "./index.html",
  "./privacy.html",
  "./manifest.webmanifest",
  "./css/style.css",
  "./js/app.js",
  "./js/store.js",
  "./js/config.js",
  "./js/calc.js",
  "./data/cards.json",
  "./icons/icon-192.svg",
  "./icons/icon-512.svg",
  "./icons/icon-maskable-512.svg",
  "./icons/apple-touch-icon.svg",
  "./art/acetic-acid.svg",
  "./art/acetone.svg",
  "./art/acetylene.svg",
  "./art/aluminium-oxide.svg",
  "./art/aluminium.svg",
  "./art/ammonia.svg",
  "./art/ammonium-chloride.svg",
  "./art/aniline.svg",
  "./art/arrhenius.svg",
  "./art/aspirin.svg",
  "./art/avogadro.svg",
  "./art/barium-sulfate.svg",
  "./art/beaker.svg",
  "./art/benzene.svg",
  "./art/benzoic-acid.svg",
  "./art/bleaching-powder.svg",
  "./art/bohr.svg",
  "./art/bromine.svg",
  "./art/burette.svg",
  "./art/butane.svg",
  "./art/calcium-carbonate.svg",
  "./art/calcium-chloride.svg",
  "./art/calcium-hydroxide.svg",
  "./art/calcium-oxide.svg",
  "./art/calcium.svg",
  "./art/carbon-dioxide.svg",
  "./art/cellulose.svg",
  "./art/chlorine.svg",
  "./art/chlorophyll.svg",
  "./art/chromium.svg",
  "./art/copper-chloride.svg",
  "./art/copper-oxide.svg",
  "./art/copper-sulfate.svg",
  "./art/copper.svg",
  "./art/crucible.svg",
  "./art/curie.svg",
  "./art/dalton.svg",
  "./art/diamond.svg",
  "./art/dna.svg",
  "./art/dropper-pipette.svg",
  "./art/electronic-balance.svg",
  "./art/ethanol.svg",
  "./art/ethyl-acetate.svg",
  "./art/ethylene.svg",
  "./art/evaporating-dish.svg",
  "./art/faraday.svg",
  "./art/formaldehyde.svg",
  "./art/fullerene.svg",
  "./art/funnel.svg",
  "./art/gas-burner.svg",
  "./art/glucose.svg",
  "./art/glycerin.svg",
  "./art/gold.svg",
  "./art/graduated-cylinder.svg",
  "./art/graphite.svg",
  "./art/hemoglobin.svg",
  "./art/hydrochloric-acid.svg",
  "./art/hydrogen-peroxide.svg",
  "./art/hydrogen.svg",
  "./art/iodine.svg",
  "./art/iron-chloride.svg",
  "./art/iron.svg",
  "./art/lavoisier.svg",
  "./art/le-chatelier.svg",
  "./art/lead.svg",
  "./art/liebig-condenser.svg",
  "./art/magnesium.svg",
  "./art/mendeleev.svg",
  "./art/methane.svg",
  "./art/naphthalene.svg",
  "./art/natural-rubber.svg",
  "./art/nickel.svg",
  "./art/nitric-acid.svg",
  "./art/nitrobenzene.svg",
  "./art/nitrogen.svg",
  "./art/nylon.svg",
  "./art/oxygen.svg",
  "./art/pet.svg",
  "./art/ph-meter.svg",
  "./art/phenol.svg",
  "./art/picric-acid.svg",
  "./art/platinum-wire.svg",
  "./art/platinum.svg",
  "./art/polyethylene.svg",
  "./art/polystyrene.svg",
  "./art/polyvinyl-chloride.svg",
  "./art/potassium-hydroxide.svg",
  "./art/potassium-nitrate.svg",
  "./art/potassium-permanganate.svg",
  "./art/potassium.svg",
  "./art/propane.svg",
  "./art/salicylic-acid.svg",
  "./art/separatory-funnel.svg",
  "./art/silicon-dioxide.svg",
  "./art/silicon.svg",
  "./art/silk.svg",
  "./art/silver-nitrate.svg",
  "./art/silver.svg",
  "./art/sodium-acetate.svg",
  "./art/sodium-bicarbonate.svg",
  "./art/sodium-carbonate.svg",
  "./art/sodium-chloride.svg",
  "./art/sodium-hydroxide.svg",
  "./art/sodium-hypochlorite.svg",
  "./art/sodium.svg",
  "./art/spatula.svg",
  "./art/starch.svg",
  "./art/styrene.svg",
  "./art/sucrose.svg",
  "./art/sulfur.svg",
  "./art/sulfuric-acid.svg",
  "./art/test-tube.svg",
  "./art/thermometer.svg",
  "./art/tin.svg",
  "./art/toluene.svg",
  "./art/urea.svg",
  "./art/volumetric-flask.svg",
  "./art/volumetric-pipette.svg",
  "./art/water.svg",
  "./art/zinc.svg"
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_VERSION);
    // 1件の失敗で全体を落とさない（失敗分は次回アクセス時に補われる）
    await Promise.allSettled(PRECACHE_URLS.map((u) => cache.add(u)));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") self.skipWaiting();
});

function isNetworkOnly(url, request) {
  if (request.method !== "GET") return true;
  // Supabase（API・認証・RPC・Edge Function）は常にネットワークのみ
  if (url.hostname.endsWith(".supabase.co")) return true;
  // 正解入りデータは公開・キャッシュ対象にしない（念のための明示除外）
  if (url.pathname.endsWith("/data/questions.json")) return true;
  return false;
}

function isPublicLibrary(url) {
  // オフライン起動に必要な公開ライブラリとフォントだけ許可（個人データは含まない）
  return url.hostname === "cdn.jsdelivr.net" ||
    url.hostname === "fonts.googleapis.com" ||
    url.hostname === "fonts.gstatic.com";
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE_VERSION);
  try {
    const response = await fetch(request);
    if (response && response.ok) cache.put(request, response.clone());
    return response;
  } catch (e) {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    if (request.mode === "navigate") {
      const shell = await cache.match("./index.html") || await cache.match("./");
      if (shell) return shell;
    }
    throw e;
  }
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(CACHE_VERSION);
  const cached = await cache.match(request);
  const network = fetch(request).then((response) => {
    if (response && (response.ok || response.type === "opaque")) {
      cache.put(request, response.clone());
    }
    return response;
  }).catch(() => null);
  return cached || network.then((r) => {
    if (!r) throw new Error("offline and not cached: " + request.url);
    return r;
  });
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  let url;
  try { url = new URL(request.url); } catch { return; }
  if (isNetworkOnly(url, request)) return; // ブラウザ通常処理（キャッシュしない）

  const sameOrigin = url.origin === self.location.origin;
  if (!sameOrigin) {
    if (isPublicLibrary(url)) event.respondWith(staleWhileRevalidate(request));
    return; // その他の外部URLはキャッシュしない
  }
  // アプリ配下（/card-quiz/）以外は対象にしない
  const scopePath = new URL(self.registration.scope).pathname;
  if (!url.pathname.startsWith(scopePath)) return;

  if (request.mode === "navigate" || /\.(?:html|js|css|json|webmanifest)$/.test(url.pathname) || url.pathname.endsWith("/")) {
    event.respondWith(networkFirst(request));
  } else {
    event.respondWith(staleWhileRevalidate(request));
  }
});
