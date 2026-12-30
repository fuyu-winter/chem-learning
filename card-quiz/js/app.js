// 画面遷移（フェーズ2）。
// ホーム / 計算問題（テーマ→レベル→出題）/
// 知識問題（日常学習用）・入試対策→知識問題（入試対策用）（単元→出題）/
// ガチャ / コレクション（カード詳細付き）。

import {
  RULES,
  loadCatalog,
  createStore,
  signInWithGoogle,
  signOut,
  peekGuestData,
  clearGuestData,
  getSupabase,
} from "./store.js";
import { SHOW_SCHOOL_LOGIN } from "./config.js";

const appEl = document.getElementById("app");
const balancesEl = document.getElementById("balances");
const navEl = document.getElementById("bottom-nav");

let store = null;
let state = null;
let catalog = null;
let currentScreen = "home";

// ~2~ を下付き、^23^ を上付きに変換する（化学式・指数表記）
export function renderFormula(text) {
  if (!text) return "";
  return escapeHtml(text)
    .replace(/~([^~]+)~/g, "<sub>$1</sub>")
    .replace(/\^([^^]+)\^/g, "<sup>$1</sup>");
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

async function refreshState() {
  state = await store.getState();
  balancesEl.innerHTML = `
    <span class="balance-chip"><span class="coin">●</span> ${state.coins} コイン</span>
    <span class="balance-chip"><span class="proton">●</span> ${state.protons} プロトン</span>`;
}

function ownedKinds() {
  return Object.values(state.ownedCards).filter((n) => n > 0).length;
}

function accuracyText() {
  const { answered, correct } = state.accuracy;
  if (!answered) return "まだ回答がありません";
  return `直近${answered}問の正答率 ${Math.round((correct / answered) * 100)}%`;
}

// 単元/テーマ・レベル別の直近20問正答率
function unitAccuracy(category, unit, level = null, knowledgeLevel = null) {
  const row = (state.accuracyByUnit || []).find((r) =>
    r.category === category && r.unit === unit &&
    (level === null || r.level === level) &&
    (knowledgeLevel === null || r.knowledge_level === knowledgeLevel));
  if (!row || !row.answered) return null;
  return Math.round((row.correct / row.answered) * 100);
}

function accuracyBadge(category, unit, level = null, knowledgeLevel = null) {
  const pct = unitAccuracy(category, unit, level, knowledgeLevel);
  return pct === null ? "" : ` ・ 正答率 ${pct}%（直近20問）`;
}


// ---------- PWA（ホーム画面追加・オフライン起動） ----------
const INSTALL_DISMISSED_KEY = "chem-card-quiz:pwa-install-dismissed:v1";
let deferredInstallPrompt = null;

function isStandaloneApp() {
  return window.matchMedia?.("(display-mode: standalone)").matches ||
    window.navigator.standalone === true;
}
function installHintDismissed() {
  try { return localStorage.getItem(INSTALL_DISMISSED_KEY) === "1"; }
  catch { return false; }
}
function dismissInstallHint() {
  try { localStorage.setItem(INSTALL_DISMISSED_KEY, "1"); } catch {}
}
function isIosSafari() {
  const ua = navigator.userAgent || "";
  const isIos = /iPhone|iPad|iPod/.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  return isIos && !/CriOS|FxiOS|EdgiOS/.test(ua);
}
function installHintHtml() {
  if (isStandaloneApp() || installHintDismissed()) return "";
  let body;
  if (deferredInstallPrompt) {
    body = `<span>ホーム画面に追加すると、アプリのようにすぐ開けます。</span>
      <button class="install-button" id="install-btn">ホーム画面に追加</button>`;
  } else if (isIosSafari()) {
    body = `<span>ホーム画面に追加するには、Safariの共有ボタンから「ホーム画面に追加」を選んでください。</span>`;
  } else {
    body = `<span>ブラウザのメニューから「ホーム画面に追加」すると、アプリのようにすぐ開けます。</span>`;
  }
  return `<section class="install-hint" aria-label="ホーム画面への追加案内">
    ${body}
    <button class="install-close" id="install-close" aria-label="案内を閉じる">×</button>
  </section>`;
}
function bindInstallHint() {
  document.getElementById("install-close")?.addEventListener("click", () => {
    dismissInstallHint();
    if (currentScreen === "home") renderHome();
  });
  document.getElementById("install-btn")?.addEventListener("click", async () => {
    if (!deferredInstallPrompt) return;
    const promptEvent = deferredInstallPrompt;
    deferredInstallPrompt = null;
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice?.outcome === "accepted") dismissInstallHint();
    } catch {}
    if (currentScreen === "home") renderHome();
  });
}
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  if (currentScreen === "home" && store && catalog) renderHome();
});
window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  dismissInstallHint();
  if (currentScreen === "home" && store && catalog) renderHome();
});
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(() => {
      // 登録できなくても通常のWebアプリとしてそのまま動く
    });
  });
}

// ---------- ホーム ----------
function renderHome() {
  const isGuest = store.mode === "guest";
  const initial = escapeHtml((store.displayName || "?").slice(0, 1));
  appEl.innerHTML = `
    <section class="card-panel">
      <div class="account-row">
        <div class="avatar">${initial}</div>
        <div>
          <div class="account-name">${escapeHtml(store.displayName)}</div>
          <div class="account-sub">
            ${isGuest ? "ゲストモード" : "学校アカウントでログイン中"} ・
            カード ${ownedKinds()} / ${catalog.cards.length} 種 ・ ${accuracyText()}
          </div>
        </div>
      </div>
      ${!isGuest && state.profile?.role === "student" ? `
        <div class="account-sub">クラス: ${escapeHtml(state.profile.className || "未設定")}
          <button class="link-button" id="class-change">変更</button></div>
      ` : ""}
      ${isGuest ? `
        <div class="guest-note">
          ゲストのデータはこのブラウザだけに保存されます。
          別の端末へ移したり、ブラウザのデータを消したあとに戻したりするには、
          下の「データ引き継ぎ」でコードを発行してメモしておいてください。
          ${SHOW_SCHOOL_LOGIN ? "学校アカウントでログインすると、進捗をサーバーに保存できます。" : ""}
        </div>
        ${SHOW_SCHOOL_LOGIN ? `<p><button class="primary-button" id="login-btn">学校アカウントでログイン</button></p>` : ""}
      ` : `
        <p><button class="ghost-button" id="logout-btn">ログアウト</button></p>
      `}
    </section>
    <section class="menu-grid">
      <button class="menu-button menu-calc" data-go="calc">
        <span class="menu-title">計算問題</span>
        <span class="menu-desc">物質量・濃度・量的関係・酸と塩基（レベル1〜3）</span>
      </button>
      <button class="menu-button menu-knowledge" data-go="knowledge">
        <span class="menu-title">知識問題（日常学習用）</span>
        <span class="menu-desc">まずはここから。教科書の基本を単元別に確認（10問）</span>
      </button>
      <button class="menu-button menu-exam" data-go="exam">
        <span class="menu-title">入試対策</span>
        <span class="menu-desc">共通テスト等を見据えた知識整理はこちら</span>
      </button>
      <button class="menu-button menu-gacha" data-go="gacha">
        <span class="menu-title">ガチャ</span>
        <span class="menu-desc">100コインでカード1枚（N60% / R28% / SR10% / UR2%）</span>
      </button>
      <button class="menu-button menu-collection" data-go="collection">
        <span class="menu-title">コレクション</span>
        <span class="menu-desc">集めたカードを見る（${ownedKinds()} / ${catalog.cards.length} 種）</span>
      </button>
      ${isGuest ? `
      <button class="menu-button menu-transfer" data-go="transfer">
        <span class="menu-title">データ引き継ぎ</span>
        <span class="menu-desc">1回限りのコードを発行して、別の端末やブラウザでも続きから遊べます</span>
      </button>` : ""}
      ${!isGuest && state.profile?.role === "teacher" ? `
      <button class="menu-button menu-teacher" data-go="teacher">
        <span class="menu-title">先生用</span>
        <span class="menu-desc">生徒一覧・単元別集計・よく間違える問題</span>
      </button>` : ""}
    </section>
    ${installHintHtml()}`;

  bindInstallHint();
  document.getElementById("login-btn")?.addEventListener("click", async () => {
    try { await signInWithGoogle(); }
    catch (e) { alert("ログインを開始できませんでした: " + e.message); }
  });
  document.getElementById("logout-btn")?.addEventListener("click", signOut);
  document.getElementById("class-change")?.addEventListener("click", () => {
    currentScreen = "class";
    renderClassSelect(false);
  });
  appEl.querySelectorAll("[data-go]").forEach((btn) =>
    btn.addEventListener("click", () => navigate(btn.dataset.go)));
}

// ---------- 計算問題テーマ選択 ----------
let calcTheme = null;
function renderCalc() {
  const themes = catalog.calcThemes.filter((t) => t.available);
  if (!calcTheme) {
    appEl.innerHTML = `
      <h2 class="screen-title">計算問題</h2>
      <div class="unit-list">
        ${themes.map((t) => `
          <button class="unit-button" data-theme="${t.id}">
            <div class="unit-name">${escapeHtml(t.name)}</div>
            <div class="unit-desc">${escapeHtml(t.description)}</div>
            <div class="unit-meta">レベル1〜3（レベル3は5問、それ以外は10問）${accuracyBadge("calc", t.id)}</div>
          </button>`).join("")}
      </div>`;
    appEl.querySelectorAll("[data-theme]").forEach((btn) =>
      btn.addEventListener("click", () => { calcTheme = btn.dataset.theme; renderCalc(); }));
    return;
  }
  const theme = themes.find((t) => t.id === calcTheme);
  appEl.innerHTML = `
    <h2 class="screen-title">計算問題：${escapeHtml(theme.name)}</h2>
    <div class="unit-list">
      ${[1, 2, 3].map((level) => `
        <button class="unit-button" data-level="${level}">
          <div class="unit-name">レベル${level}</div>
          <div class="unit-meta">${level === 3 ? "5問" : "10問"} ・ 正解1問15コイン ・ 5問連続正解でボーナス${level * 20}コイン${accuracyBadge("calc", theme.id, level)}</div>
        </button>`).join("")}
    </div>
    <p><button class="ghost-button" id="calc-back">テーマ選択に戻る</button></p>`;
  appEl.querySelectorAll("[data-level]").forEach((btn) =>
    btn.addEventListener("click", () =>
      startCalcQuiz(theme, Number(btn.dataset.level))));
  document.getElementById("calc-back").addEventListener("click", () => {
    calcTheme = null; renderCalc();
  });
}

// ---------- 知識問題単元選択（日常学習用 / 入試対策用） ----------
let knowledgeSubject = "basic";
const KNOWLEDGE_LEVELS = {
  basic: { label: "日常学習用", firstCoins: RULES.rewardKnowledgeFirstCorrect },
  exam: { label: "入試対策用", firstCoins: RULES.rewardKnowledgeExamFirstCorrect },
};

function renderKnowledge(level = "basic") {
  const info = KNOWLEDGE_LEVELS[level];
  const units = catalog.units.filter((u) => u.subject === knowledgeSubject);
  appEl.innerHTML = `
    <h2 class="screen-title">知識問題（${info.label}）</h2>
    <div class="tab-row">
      <button class="tab-button ${knowledgeSubject === "basic" ? "active" : ""}" data-subject="basic">化学基礎</button>
      <button class="tab-button ${knowledgeSubject === "chemistry" ? "active" : ""}" data-subject="chemistry">化学</button>
    </div>
    <div class="unit-list">
      ${units.map((u) => `
        <button class="unit-button" data-unit="${u.id}">
          <div class="unit-name">${escapeHtml(u.name)}</div>
          <div class="unit-desc">${escapeHtml(u.description)}</div>
          <div class="unit-meta">全${u.knowledgeCounts?.[level] ?? u.knowledgeCount}問から10問出題 ・ 初正解${info.firstCoins}コイン・正解済み10コイン ・ 5問連続正解でボーナス10コイン${accuracyBadge("knowledge", u.id, null, level)}</div>
        </button>`).join("")}
    </div>
    ${level === "exam" ? `<p><button class="ghost-button" id="exam-back">入試対策に戻る</button></p>` : ""}
    `;
  appEl.querySelectorAll("[data-unit]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const unit = catalog.units.find((u) => u.id === btn.dataset.unit);
      startKnowledgeQuiz(unit, level);
    }));
  appEl.querySelectorAll("[data-subject]").forEach((btn) =>
    btn.addEventListener("click", () => {
      knowledgeSubject = btn.dataset.subject;
      renderKnowledge(level);
    }));
  document.getElementById("exam-back")?.addEventListener("click", () =>
    navigate("exam"));
}

// ---------- 入試対策（入口画面。今は知識問題のみ、将来拡張用） ----------
function renderExam() {
  appEl.innerHTML = `
    <h2 class="screen-title">入試対策</h2>
    <section class="menu-grid">
      <button class="menu-button menu-exam" id="exam-knowledge">
        <span class="menu-title">知識問題（入試対策用）</span>
        <span class="menu-desc">共通テスト等を見据えた知識整理。正誤判定や知識の組み合わせ（10問）</span>
      </button>
    </section>`;
  document.getElementById("exam-knowledge").addEventListener("click", () =>
    navigate("knowledge-exam"));
}

// ---------- ガチャ ----------
let gachaTab = "coin"; // 'coin' | 'proton'（通貨ごとに画面を分ける）
function cardHtml(card, copies, clickable = false, detail = false) {
  return `
    <div class="game-card rarity-${card.rarity}" ${clickable ? `data-card="${card.id}" role="button" tabindex="0"` : ""}
         style="background: linear-gradient(155deg, hsl(${card.hue ?? 210} 65% 30%) 0%, hsl(${card.hue ?? 210} 70% 16%) 55%, hsl(${((card.hue ?? 210) + 40) % 360} 65% 22%) 100%)">
      <div class="card-top">
        <span class="rarity">${card.rarity}</span>
        <span class="card-category">${escapeHtml(card.category || card.kind || "")}</span>
      </div>
      <div class="card-art"><img src="art/${card.id}.svg" alt="${escapeHtml(card.name)}のイラスト" loading="lazy"></div>
      <div class="card-symbol">${renderFormula(card.symbol)}</div>
      <div class="card-name">${escapeHtml(card.name)}</div>
      ${detail ? `
      <div class="card-info">
        <p class="card-fact">${renderFormula(card.fact || "")}</p>
        <div class="card-info-row">
          <span class="label">${escapeHtml(card.statLabel || "")}</span>
          <span class="value">${renderFormula(card.statValue || "")}</span>
        </div>
      </div>` : `
      <div class="card-stat">${escapeHtml(card.statLabel || "")} ${renderFormula(card.statValue || "")}</div>`}
      ${copies ? `<span class="copies${copies >= 4 ? " copies-max" : ""}">×${copies}/4</span>` : ""}
    </div>`;
}

function cardBackHtml(floating = false) {
  return `
    <div class="card-back${floating ? " floating" : ""}" aria-hidden="true">
      <div class="card-back-medallion">
        <svg width="52" height="52" viewBox="0 0 48 48" fill="none"><path d="M19 6h10M21 6v12L10 38a4 4 0 0 0 3.6 6h20.8A4 4 0 0 0 38 38L27 18V6" stroke="#f5c542" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M15 32h18" stroke="#f5c542" stroke-width="2.6" stroke-linecap="round"/><circle cx="21" cy="38" r="2.2" fill="#f5c542"/><circle cx="28" cy="41" r="1.6" fill="#f5c542"/></svg>
      </div>
      <div class="card-back-label">CHEM CARD</div>
    </div>`;
}

// カード詳細（所持カードのみ。未所持は開けない）
function showCardDetail(cardId) {
  const card = catalog.cards.find((c) => c.id === cardId);
  const copies = state.ownedCards[cardId] || 0;
  if (!card || !copies) return;
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
    <div class="modal-card">
      ${cardHtml(card, copies, false, true)}
      <p class="card-kind">${escapeHtml(card.kind)} ・ ${escapeHtml(card.category || "")}</p>
      <button class="primary-button" id="modal-close">閉じる</button>
    </div>`;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });
  overlay.querySelector("#modal-close").addEventListener("click", close);
}

function renderGacha(resultHtml = "", errorText = "") {
  const isCoin = gachaTab === "coin";
  const canDraw = isCoin
    ? state.coins >= RULES.packCost
    : state.protons >= RULES.urPackCostProtons;
  appEl.innerHTML = `
    <h2 class="screen-title">ガチャ</h2>
    <div class="tab-row">
      <button class="tab-button ${isCoin ? "active" : ""}" data-tab="coin">通常ガチャ（コイン）</button>
      <button class="tab-button ${!isCoin ? "active" : ""}" data-tab="proton">UR確定ガチャ（プロトン）</button>
    </div>
    <section class="card-panel" style="text-align:center">
      ${resultHtml ? "" : cardBackHtml(true)}
      ${isCoin ? `
        <p class="gacha-balance"><strong>100コイン</strong>でカード1枚<br>
        排出率 N60% / R28% / SR10% / UR2%<br>
        所持コイン: <strong>${state.coins}</strong></p>
        <button class="primary-button draw-button draw-coin" id="draw-btn" ${canDraw ? "" : "disabled"}>ガチャを引く</button>
      ` : `
        <p class="gacha-balance"><strong>100プロトン</strong>でURカード1枚確定<br>
        所持4枚未満のURを優先して排出します<br>
        所持プロトン: <strong>${state.protons}</strong></p>
        <button class="primary-button draw-button draw-proton" id="draw-btn" ${canDraw ? "" : "disabled"}>UR確定ガチャを引く</button>
      `}
      ${errorText ? `<p class="error-note">${escapeHtml(errorText)}</p>` : ""}
      <div class="gacha-result">${resultHtml}</div>
    </section>`;
  const flipInner = appEl.querySelector(".flip-inner");
  if (flipInner) {
    setTimeout(() => flipInner.classList.add("flipped"), 350);
    flipInner.addEventListener("click", () => flipInner.classList.toggle("flipped"));
  }
  appEl.querySelectorAll("[data-tab]").forEach((btn) =>
    btn.addEventListener("click", () => { gachaTab = btn.dataset.tab; renderGacha(); }));
  document.getElementById("draw-btn")?.addEventListener("click", async () => {
    try {
      const result = isCoin ? await store.openPack() : await store.openUrPack();
      await refreshState();
      const card = catalog.cards.find((c) => c.id === result.cardId);
      const badge = result.convertedProtons
        ? `<span class="gacha-badge badge-convert">余剰 → +${result.convertedProtons}プロトン</span>`
        : result.copies === 1
          ? `<span class="gacha-badge badge-new">NEW!</span>`
          : `<span class="gacha-badge">${result.copies}枚目（所持 ${result.copies}/4）</span>`;
      const note = result.convertedProtons
        ? `<p class="pop-in">すでに4枚持っていたので、${result.convertedProtons}プロトンに変換されました。</p>`
        : `<p class="pop-in">${escapeHtml(card.fact || "")}</p>`;
      const flip = `
        <div class="flip-wrap">${badge}
          <div class="flip-inner" role="button" tabindex="0" aria-label="カードをめくる">
            <div class="flip-face flip-back">${cardBackHtml()}</div>
            <div class="flip-face flip-front">${cardHtml(card, result.copies)}</div>
          </div>
        </div>`;
      renderGacha(flip + note);
    } catch (e) {
      renderGacha("", e.message || "ガチャを引けませんでした");
    }
  });
}

// ---------- コレクション ----------
let filterRarity = "all";
let filterKind = "all";
const KINDS = ["無機化合物", "有機化合物", "高分子化合物", "元素・単体", "実験器具", "人物"];

function renderCollection() {
  const filtered = catalog.cards.filter((c) =>
    (filterRarity === "all" || c.rarity === filterRarity) &&
    (filterKind === "all" || c.kind === filterKind));
  const ownedInFilter = filtered.filter((c) => (state.ownedCards[c.id] || 0) > 0).length;

  const rarityBtn = (value, label) => {
    const count = catalog.cards.filter((c) =>
      (value === "all" || c.rarity === value) && (state.ownedCards[c.id] || 0) > 0).length;
    return `<button class="filter-button ${filterRarity === value ? "active" : ""}" data-rarity="${value}">${label}（${count}）</button>`;
  };
  const kindBtn = (value, label) => {
    const count = catalog.cards.filter((c) =>
      (value === "all" || c.kind === value) && (state.ownedCards[c.id] || 0) > 0).length;
    return `<button class="filter-button ${filterKind === value ? "active" : ""}" data-kind="${value}">${label}（${count}）</button>`;
  };

  appEl.innerHTML = `
    <h2 class="screen-title">コレクション</h2>
    <p>所持 ${ownedKinds()} / ${catalog.cards.length} 種類
       （表示中: 所持 ${ownedInFilter} / ${filtered.length} 種）</p>
    <div class="filter-row">
      ${rarityBtn("all", "すべて")}${rarityBtn("N", "N")}${rarityBtn("R", "R")}${rarityBtn("SR", "SR")}${rarityBtn("UR", "UR")}
    </div>
    <div class="filter-row">
      ${kindBtn("all", "すべて")}${KINDS.map((k) => kindBtn(k, k)).join("")}
    </div>
    ${filtered.length === 0
      ? `<p class="empty-note">この条件のカードはありません。</p>`
      : `<div class="card-grid">${filtered.map((card) => {
          const copies = state.ownedCards[card.id] || 0;
          if (!copies) {
            return `<div class="game-card unowned">
              <div class="card-top"><span class="rarity">${card.rarity}</span></div>
              <div class="unowned-mark">?</div>
              <div class="card-name">？？？</div>
              <div class="card-stat">未所持</div>
            </div>`;
          }
          return cardHtml(card, copies, true);
        }).join("")}</div>`}`;

  appEl.querySelectorAll("[data-rarity]").forEach((btn) =>
    btn.addEventListener("click", () => { filterRarity = btn.dataset.rarity; renderCollection(); }));
  appEl.querySelectorAll("[data-kind]").forEach((btn) =>
    btn.addEventListener("click", () => { filterKind = btn.dataset.kind; renderCollection(); }));
  appEl.querySelectorAll("[data-card]").forEach((el) =>
    el.addEventListener("click", () => showCardDetail(el.dataset.card)));
}

// ---------- クイズ本体 ----------
let quiz = null; // 進行中セッション

function shuffleArray(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function quizHeaderHtml() {
  const total = quiz.questions.length;
  const bonusEvery = quiz.kind === "knowledge"
    ? RULES.streakBonusKnowledgeEvery : RULES.streakBonusCalcEvery;
  const bonusCoins = quiz.kind === "knowledge"
    ? RULES.streakBonusKnowledgeCoins
    : quiz.level * RULES.streakBonusCalcCoinsPerLevel;
  const remain = bonusEvery - quiz.streak;
  return `
    <div class="quiz-header">
      <span>${quiz.title}</span>
      <span>${Math.min(quiz.index + 1, total)} / ${total} 問</span>
    </div>
    <div class="quiz-status">
      <span>獲得予定 ${quiz.pendingCoins} コイン</span>
      <span>連続正解 ${quiz.streak}（あと${remain}問でボーナス${bonusCoins}コイン）</span>
    </div>
    <div class="progress-bar"><div style="width:${(quiz.index / total) * 100}%"></div></div>`;
}

async function startKnowledgeQuiz(unit, level = "basic") {
  appEl.innerHTML = `<p class="loading">問題を用意しています…</p>`;
  try {
    const { sessionId, questions } =
      await store.startKnowledge(unit.subject, unit.id, level);
    quiz = {
      kind: "knowledge",
      title: `知識問題（${KNOWLEDGE_LEVELS[level].label}）：${unit.name}`,
      sessionId, questions, index: 0, streak: 0,
      pendingCoins: 0, bonusCoins: 0, correctCount: 0,
      retry: () => startKnowledgeQuiz(unit, level),
    };
    renderKnowledgeQuestion();
  } catch (e) {
    appEl.innerHTML = `<p class="error-note">問題を取得できませんでした: ${escapeHtml(e.message || e)}</p>
      <p><button class="ghost-button" onclick="location.reload()">戻る</button></p>`;
  }
}

function renderKnowledgeQuestion() {
  const q = quiz.questions[quiz.index];
  // 選択肢は表示時にシャッフルし、判定には元の番号を送る
  const order = shuffleArray(q.choices.map((_, i) => i));
  quiz.currentOrder = order;
  quiz.answered = false;
  appEl.innerHTML = `
    ${quizHeaderHtml()}
    <section class="card-panel">
      <p class="quiz-prompt">${renderFormula(q.question)}</p>
      <div class="choice-list">
        ${order.map((origIdx, pos) => `
          <button class="choice-button" data-pos="${pos}">${renderFormula(q.choices[origIdx])}</button>`).join("")}
      </div>
      <div id="quiz-feedback"></div>
    </section>`;
  appEl.querySelectorAll(".choice-button").forEach((btn) =>
    btn.addEventListener("click", () => answerKnowledgeChoice(Number(btn.dataset.pos))));
}

async function answerKnowledgeChoice(pos) {
  if (quiz.answered) return; // 二重回答防止
  quiz.answered = true;
  const q = quiz.questions[quiz.index];
  const chosenOrig = quiz.currentOrder[pos];
  const buttons = [...appEl.querySelectorAll(".choice-button")];
  buttons.forEach((b) => { b.disabled = true; });
  let result;
  try {
    result = await store.answerKnowledge(quiz.sessionId, q.id, chosenOrig);
  } catch (e) {
    document.getElementById("quiz-feedback").innerHTML =
      `<p class="error-note">判定に失敗しました: ${escapeHtml(e.message || e)}</p>`;
    return;
  }
  quiz.streak = result.currentStreak;
  if (result.isCorrect) quiz.correctCount += 1;
  quiz.bonusCoins += result.bonusCoins;
  quiz.pendingCoins += (result.earnedCoins ?? 0) + result.bonusCoins;
  buttons.forEach((b, i) => {
    const orig = quiz.currentOrder[i];
    if (orig === result.correctIndex) b.classList.add("choice-correct");
    if (i === pos && !result.isCorrect) b.classList.add("choice-wrong");
    if (i === pos) b.classList.add("choice-chosen");
  });
  const isLast = quiz.index + 1 >= quiz.questions.length;
  document.getElementById("quiz-feedback").innerHTML = `
    <p class="quiz-verdict ${result.isCorrect ? "ok" : "ng"}">
      ${result.isCorrect ? "正解！" : "不正解…"}
      ${result.isFirstCorrect ? `初めての正解 +${result.earnedCoins}コイン！` : ""}
      ${result.isCorrect && !result.isFirstCorrect ? `+${result.earnedCoins}コイン` : ""}
      ${result.bonusCoins ? `連続正解ボーナス +${result.bonusCoins}コイン！` : ""}
    </p>
    <p class="quiz-explanation">${renderFormula(result.explanation || "")}</p>
    <button class="primary-button" id="quiz-next">${isLast ? "結果を見る" : "次の問題へ"}</button>`;
  const next = () => advanceQuiz();
  document.getElementById("quiz-next").addEventListener("click", next);
  quiz.enterHandler = (e) => {
    if (e.key === "Enter" && !e.repeat) { e.preventDefault(); next(); }
  };
  document.addEventListener("keydown", quiz.enterHandler);
}

async function startCalcQuiz(theme, level) {
  appEl.innerHTML = `<p class="loading">問題を用意しています…</p>`;
  try {
    const { sessionId, questions } = await store.startCalc(theme.id, level);
    quiz = {
      kind: "calc", title: `計算問題：${theme.name} レベル${level}`,
      sessionId, questions, index: 0, streak: 0, level,
      pendingCoins: 0, bonusCoins: 0, correctCount: 0,
      retry: () => startCalcQuiz(theme, level),
    };
    renderCalcQuestion();
  } catch (e) {
    appEl.innerHTML = `<p class="error-note">問題を取得できませんでした: ${escapeHtml(e.message || e)}</p>
      <p><button class="ghost-button" onclick="location.reload()">戻る</button></p>`;
  }
}

function renderCalcQuestion() {
  const q = quiz.questions[quiz.index];
  quiz.answered = false;
  appEl.innerHTML = `
    ${quizHeaderHtml()}
    <section class="card-panel">
      <p class="quiz-category">${escapeHtml(q.category || "")}</p>
      <p class="quiz-prompt">${renderFormula(q.prompt)}</p>
      ${q.reference ? `<p class="quiz-reference">${renderFormula(q.reference)}</p>` : ""}
      <div class="calc-answer-row">
        <input id="calc-input" type="text" inputmode="decimal" autocomplete="off"
               placeholder="答えを入力" aria-label="答え">
        ${q.unit ? `<span class="calc-unit">${renderFormula(q.unit)}</span>` : ""}
        <button type="button" class="calc-insert-button" data-insert="×10^" aria-label="指数（×10の何乗）を入力">×10<sup>□</sup></button>
        <button type="button" class="calc-insert-button" data-insert="-" aria-label="マイナスを入力">−</button>
        <button class="primary-button" id="calc-submit">解答する</button>
      </div>
      <p class="quiz-hint">Enterキーで解答表示、もう一度Enterで次の問題へ。指数は「×10<sup>□</sup>」ボタンで入力できます（例：1.2 と打ってボタン、続けて 24）。</p>
      <div id="quiz-feedback"></div>
    </section>`;
  const input = document.getElementById("calc-input");
  input.focus();
  // Enterで解答表示→Enterで次へ。キーリピート（長押し）では2段階進まない。
  input.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.repeat) return;
    e.preventDefault();
    if (!quiz.answered) submitCalcAnswer();
    else advanceQuiz();
  });
  // スマホの数字キーボードでは × や ^ が打てないため、挿入ボタンを用意する
  appEl.querySelectorAll(".calc-insert-button").forEach((btn) => {
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", () => {
      if (quiz.answered) return;
      const text = btn.dataset.insert;
      const start = input.selectionStart ?? input.value.length;
      const end = input.selectionEnd ?? input.value.length;
      input.value = input.value.slice(0, start) + text + input.value.slice(end);
      input.focus();
      input.setSelectionRange(start + text.length, start + text.length);
    });
  });
  document.getElementById("calc-submit").addEventListener("click", () => {
    if (!quiz.answered) submitCalcAnswer();
    else advanceQuiz();
  });
}

async function submitCalcAnswer() {
  if (quiz.answered) return;
  quiz.answered = true;
  const input = document.getElementById("calc-input");
  const submitBtn = document.getElementById("calc-submit");
  input.disabled = true;
  submitBtn.disabled = true;
  let result;
  try {
    result = await store.answerCalc(quiz.sessionId, quiz.index, input.value);
  } catch (e) {
    // 入力解釈エラー等は回答として記録されていないので、打ち直しできるように戻す
    quiz.answered = false;
    input.disabled = false;
    submitBtn.disabled = false;
    document.getElementById("quiz-feedback").innerHTML =
      `<p class="error-note">${escapeHtml(e.message || e)}</p>`;
    input.focus();
    return;
  }
  quiz.streak = result.currentStreak;
  if (result.isCorrect) quiz.correctCount += 1;
  quiz.bonusCoins += result.bonusCoins;
  quiz.pendingCoins += (result.earnedCoins ?? 0) + result.bonusCoins;
  const isLast = quiz.index + 1 >= quiz.questions.length;
  document.getElementById("quiz-feedback").innerHTML = `
    <p class="quiz-verdict ${result.isCorrect ? "ok" : "ng"}">
      ${result.isCorrect ? "正解！" : `不正解… 正解は ${renderFormula(result.correctAnswerText)}`}
      ${result.bonusCoins ? `連続正解ボーナス +${result.bonusCoins}コイン！` : ""}
    </p>
    <p class="quiz-explanation">${renderFormula(result.explanation || "")}</p>`;
  submitBtn.textContent = isLast ? "結果を見る" : "次の問題へ";
  submitBtn.disabled = false;
  input.disabled = false; // Enterで次へ進めるようフォーカスを戻す（値は変更不可扱い）
  input.readOnly = true;
  input.focus();
}

function advanceQuiz() {
  if (quiz.enterHandler) {
    document.removeEventListener("keydown", quiz.enterHandler);
    quiz.enterHandler = null;
  }
  quiz.index += 1;
  if (quiz.index >= quiz.questions.length) {
    renderQuizResult();
  } else if (quiz.kind === "knowledge") {
    renderKnowledgeQuestion();
  } else {
    renderCalcQuestion();
  }
}

let claimInFlight = false;
async function renderQuizResult() {
  appEl.innerHTML = `<p class="loading">結果を集計しています…</p>`;
  let claim;
  try {
    if (claimInFlight) return;
    claimInFlight = true;
    claim = await store.claimCoins(quiz.sessionId);
  } catch (e) {
    claimInFlight = false;
    appEl.innerHTML = `<p class="error-note">コイン付与に失敗しました: ${escapeHtml(e.message || e)}</p>`;
    return;
  }
  claimInFlight = false;
  await refreshState();
  const total = quiz.questions.length;
  const baseCoins = claim.earnedCoins - claim.bonusCoins;
  appEl.innerHTML = `
    <h2 class="screen-title">結果：${escapeHtml(quiz.title)}</h2>
    <section class="card-panel" style="text-align:center">
      <p class="result-score">${claim.correctCount} / ${total} 問正解</p>
      <div class="result-breakdown">
        <p>正解コイン: ${baseCoins} コイン</p>
        <p>連続正解ボーナス: ${claim.bonusCoins} コイン</p>
        <p class="result-total">合計 +${claim.earnedCoins} コイン（所持 ${state.coins} コイン）</p>
      </div>
      <div class="result-actions">
        <button class="primary-button" id="result-retry">もう一度</button>
        <button class="ghost-button" id="result-gacha">ガチャへ</button>
        <button class="ghost-button" id="result-home">ホームへ</button>
      </div>
    </section>`;
  const retry = quiz.retry;
  quiz = null;
  document.getElementById("result-retry").addEventListener("click", retry);
  document.getElementById("result-gacha").addEventListener("click", () => navigate("gacha"));
  document.getElementById("result-home").addEventListener("click", () => navigate("home"));
}

// ---------- クラス選択（生徒の初回・変更） ----------
const CLASS_OPTIONS = [
  ...Array.from({ length: 13 }, (_, i) => `${i + 1}組`),
  "E1", "E2",
];

function needsClassSelection() {
  return store.mode === "user" && state?.profile?.role === "student" &&
    !state.profile.className;
}

let classSelect = { grade: null, klass: null, first: false };

function renderClassSelect(first = false) {
  const current = state.profile?.className || "";
  const m = current.match(/^([1-3])年(.+)$/);
  classSelect = {
    grade: m ? Number(m[1]) : null,
    klass: m ? m[2] : null,
    first,
  };
  drawClassSelect();
}

function drawClassSelect() {
  const { grade, klass, first } = classSelect;
  const chosen = grade && klass ? `${grade}年${klass}` : null;
  appEl.innerHTML = `
    <h2 class="screen-title">${first ? "クラスを選んでください" : "クラスを変更"}</h2>
    <section class="card-panel">
      <p>${first
        ? "はじめに、自分の学年とクラスを選んでください。先生が学習の様子を確認するために使います。"
        : "進級や間違いのときは、ここでクラスを変更できます。"}</p>
      <p class="class-select-label">学年</p>
      <div class="filter-row">
        ${[1, 2, 3].map((g) => `
          <button class="filter-button ${grade === g ? "active" : ""}" data-grade="${g}">${g}年</button>`).join("")}
      </div>
      <p class="class-select-label">クラス</p>
      <div class="filter-row">
        ${CLASS_OPTIONS.map((c) => `
          <button class="filter-button ${klass === c ? "active" : ""}" data-klass="${c}">${c}</button>`).join("")}
      </div>
      <p class="class-select-chosen">${chosen ? `選択中: <strong>${escapeHtml(chosen)}</strong>` : "学年とクラスを選んでください"}</p>
      <div class="result-actions">
        <button class="primary-button" id="class-save" ${chosen ? "" : "disabled"}>このクラスで決定</button>
        ${first ? "" : `<button class="ghost-button" id="class-cancel">キャンセル</button>`}
      </div>
      <div id="class-error"></div>
    </section>`;
  appEl.querySelectorAll("[data-grade]").forEach((btn) =>
    btn.addEventListener("click", () => {
      classSelect.grade = Number(btn.dataset.grade); drawClassSelect();
    }));
  appEl.querySelectorAll("[data-klass]").forEach((btn) =>
    btn.addEventListener("click", () => {
      classSelect.klass = btn.dataset.klass; drawClassSelect();
    }));
  document.getElementById("class-cancel")?.addEventListener("click", () => navigate("home"));
  document.getElementById("class-save")?.addEventListener("click", async () => {
    try {
      await store.setMyClass(chosen);
      await refreshState();
      navigate("home");
    } catch (e) {
      document.getElementById("class-error").innerHTML =
        `<p class="error-note">保存できませんでした: ${escapeHtml(e.message || e)}</p>`;
    }
  });
}

// ---------- 先生用ダッシュボード ----------
let teacherFilterClass = ""; // ""=全体, "__unset__"=未設定, それ以外=クラス名
let teacherSort = "name";    // name | accuracy | answered | last
let teacherData = null;

function unitLabel(category, subject, unit) {
  if (category === "calc") {
    const t = catalog.calcThemes.find((x) => x.id === unit);
    return `計算：${t ? t.name : unit}`;
  }
  const u = catalog.units.find((x) => x.id === unit && x.subject === subject);
  const subj = subject === "chemistry" ? "化学" : "化学基礎";
  return `${subj}：${u ? u.name : unit}`;
}

function pctText(correct, answered) {
  if (!answered) return "—";
  return `${Math.round((correct / answered) * 100)}%`;
}

function dateText(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

function sortedStudents(students) {
  const arr = [...students];
  const acc = (s) => s.recent_answered ? s.recent_correct / s.recent_answered : -1;
  if (teacherSort === "accuracy") arr.sort((a, b) => acc(b) - acc(a));
  else if (teacherSort === "answered") arr.sort((a, b) => b.answered_total - a.answered_total);
  else if (teacherSort === "last") {
    arr.sort((a, b) => String(b.last_played_at || "").localeCompare(String(a.last_played_at || "")));
  } else {
    arr.sort((a, b) =>
      String(a.class_name || "～").localeCompare(String(b.class_name || "～"), "ja") ||
      String(a.display_name).localeCompare(String(b.display_name), "ja"));
  }
  return arr;
}

async function renderTeacher() {
  appEl.innerHTML = `<p class="loading">集計しています…</p>`;
  try {
    teacherData = await store.teacherDashboard(teacherFilterClass || null);
  } catch (e) {
    appEl.innerHTML = `<p class="error-note">先生用データを読み込めませんでした: ${escapeHtml(e.message || e)}</p>
      <p><button class="ghost-button" id="teacher-back">ホームへ</button></p>`;
    document.getElementById("teacher-back").addEventListener("click", () => navigate("home"));
    return;
  }
  drawTeacher();
}

function drawTeacher() {
  const { students, units, hard_questions: hard, classes } = teacherData;
  const rows = sortedStudents(students);
  appEl.innerHTML = `
    <h2 class="screen-title">先生用ダッシュボード</h2>
    <section class="card-panel">
      <div class="teacher-controls">
        <label>クラス
          <select id="teacher-class-filter">
            <option value="" ${teacherFilterClass === "" ? "selected" : ""}>全体</option>
            ${classes.map((c) => `
              <option value="${escapeHtml(c)}" ${teacherFilterClass === c ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
            <option value="__unset__" ${teacherFilterClass === "__unset__" ? "selected" : ""}>クラス未設定</option>
          </select>
        </label>
        <label>並び替え
          <select id="teacher-sort">
            <option value="name" ${teacherSort === "name" ? "selected" : ""}>クラス・名前順</option>
            <option value="accuracy" ${teacherSort === "accuracy" ? "selected" : ""}>直近正答率順</option>
            <option value="answered" ${teacherSort === "answered" ? "selected" : ""}>回答数順</option>
            <option value="last" ${teacherSort === "last" ? "selected" : ""}>最終プレイ順</option>
          </select>
        </label>
        <button class="ghost-button" id="teacher-csv">CSV出力</button>
      </div>
      <p class="teacher-note">${rows.length}人を表示中（先生自身の行には「先生」と表示されます）。名前を押すと詳細が見られます。</p>
      <div class="table-scroll">
        <table class="teacher-table">
          <thead><tr>
            <th>名前</th><th>クラス</th><th>最終プレイ</th><th>回答数</th>
            <th>直近20問正答率</th><th>カード所持</th><th>コイン</th>
          </tr></thead>
          <tbody>
            ${rows.map((s) => `
              <tr>
                <td><button class="link-button" data-student="${s.user_id}">${escapeHtml(s.display_name || "(名前なし)")}</button>
                    ${s.role === "teacher" ? `<span class="teacher-badge">先生</span>` : ""}</td>
                <td>${escapeHtml(s.class_name || "未設定")}</td>
                <td>${dateText(s.last_played_at)}</td>
                <td>${s.answered_total}</td>
                <td>${s.recent_answered ? `${pctText(s.recent_correct, s.recent_answered)}（${s.recent_correct}/${s.recent_answered}）` : "—"}</td>
                <td>${s.owned_kinds} / ${s.total_cards}</td>
                <td>${s.coins}</td>
              </tr>`).join("") || `<tr><td colspan="7">該当する生徒がいません。</td></tr>`}
          </tbody>
        </table>
      </div>
    </section>

    <section class="card-panel">
      <h3 class="teacher-heading">単元別集計${teacherFilterClass && teacherFilterClass !== "__unset__" ? `（${escapeHtml(teacherFilterClass)}）` : teacherFilterClass === "__unset__" ? "（クラス未設定）" : "（全体）"}</h3>
      <div class="table-scroll">
        <table class="teacher-table">
          <thead><tr><th>単元・テーマ</th><th>回答数</th><th>正答率</th><th>取り組んだ人数</th></tr></thead>
          <tbody>
            ${units.map((u) => `
              <tr>
                <td>${escapeHtml(unitLabel(u.category, u.subject, u.unit))}</td>
                <td>${u.answered}</td>
                <td>${pctText(u.correct, u.answered)}</td>
                <td>${u.students}</td>
              </tr>`).join("") || `<tr><td colspan="4">まだ回答データがありません。</td></tr>`}
          </tbody>
        </table>
      </div>
    </section>

    <section class="card-panel">
      <h3 class="teacher-heading">よく間違える知識問題（誤答率順・回答5回以上）</h3>
      ${hard.length ? `
        <ol class="hard-list">
          ${hard.map((h) => `
            <li>
              <div>${renderFormula(h.question)}</div>
              <div class="hard-meta">${escapeHtml(h.subject === "chemistry" ? "化学" : "化学基礎")}：${escapeHtml(h.unit_name)}
                ・ 回答${h.answered}回 ・ 誤答率${Math.round(h.wrong_rate * 100)}%（${h.wrong}/${h.answered}）</div>
            </li>`).join("")}
        </ol>`
        : `<p class="empty-note">回答5回以上の問題がまだありません。</p>`}
    </section>`;

  document.getElementById("teacher-class-filter").addEventListener("change", (e) => {
    teacherFilterClass = e.target.value;
    renderTeacher();
  });
  document.getElementById("teacher-sort").addEventListener("change", (e) => {
    teacherSort = e.target.value;
    drawTeacher();
  });
  document.getElementById("teacher-csv").addEventListener("click", () => downloadTeacherCsv(rows));
  appEl.querySelectorAll("[data-student]").forEach((btn) =>
    btn.addEventListener("click", () => renderTeacherStudent(btn.dataset.student)));
}

function downloadTeacherCsv(rows) {
  const header = ["名前", "メールアドレス", "クラス", "役割", "最終プレイ日",
    "回答数", "直近20問正解数", "直近20問回答数", "直近20問正答率(%)",
    "カード所持種類", "カード全種類", "コイン", "プロトン", "ガチャ回数"];
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [header.map(esc).join(",")];
  for (const s of rows) {
    lines.push([
      s.display_name, s.email, s.class_name || "", s.role,
      s.last_played_at ? dateText(s.last_played_at) : "",
      s.answered_total, s.recent_correct, s.recent_answered,
      s.recent_answered ? Math.round((s.recent_correct / s.recent_answered) * 100) : "",
      s.owned_kinds, s.total_cards, s.coins, s.protons, s.packs_opened,
    ].map(esc).join(","));
  }
  // Excelで文字化けしないようBOM付きUTF-8
  const blob = new Blob(["\uFEFF" + lines.join("\r\n")],
    { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const today = new Date();
  a.href = url;
  a.download = `chem-card-quiz-students-${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, "0")}${String(today.getDate()).padStart(2, "0")}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

async function renderTeacherStudent(userId) {
  appEl.innerHTML = `<p class="loading">読み込んでいます…</p>`;
  let detail;
  try {
    detail = await store.teacherStudentDetail(userId);
  } catch (e) {
    appEl.innerHTML = `<p class="error-note">詳細を読み込めませんでした: ${escapeHtml(e.message || e)}</p>
      <p><button class="ghost-button" id="detail-back">一覧に戻る</button></p>`;
    document.getElementById("detail-back").addEventListener("click", renderTeacher);
    return;
  }
  const p = detail.profile;
  appEl.innerHTML = `
    <h2 class="screen-title">${escapeHtml(p.display_name || "(名前なし)")}
      ${p.role === "teacher" ? `<span class="teacher-badge">先生</span>` : ""}</h2>
    <section class="card-panel">
      <p>${escapeHtml(p.class_name || "クラス未設定")} ・ ${escapeHtml(p.email)}<br>
      カード ${p.owned_kinds} / ${p.total_cards} 種 ・ コイン ${p.coins} ・
      プロトン ${p.protons} ・ ガチャ ${p.packs_opened} 回</p>
      <h3 class="teacher-heading">単元別正答率</h3>
      <div class="table-scroll">
        <table class="teacher-table">
          <thead><tr><th>単元・テーマ</th><th>回答数</th><th>正答率</th></tr></thead>
          <tbody>
            ${detail.by_unit.map((u) => `
              <tr>
                <td>${escapeHtml(unitLabel(u.category, u.subject, u.unit))}${u.level ? ` レベル${u.level}` : ""}</td>
                <td>${u.answered}</td>
                <td>${pctText(u.correct, u.answered)}（${u.correct}/${u.answered}）</td>
              </tr>`).join("") || `<tr><td colspan="3">まだ回答データがありません。</td></tr>`}
          </tbody>
        </table>
      </div>
      <h3 class="teacher-heading">最近の回答履歴（30件）</h3>
      <ul class="history-list">
        ${detail.recent.map((r) => `
          <li>
            <span class="${r.is_correct ? "history-ok" : "history-ng"}">${r.is_correct ? "○" : "×"}</span>
            ${dateText(r.answered_at)} ${escapeHtml(unitLabel(r.category, r.subject, r.unit))}${r.level ? ` レベル${r.level}` : ""}
            ${r.question ? `<div class="hard-meta">${renderFormula(r.question)}</div>` : ""}
          </li>`).join("") || `<li>履歴がありません。</li>`}
      </ul>
      <p><button class="ghost-button" id="detail-back">一覧に戻る</button></p>
    </section>`;
  document.getElementById("detail-back").addEventListener("click", renderTeacher);
}

// ---------- データ引き継ぎ（ゲストのみ） ----------
let transferMessage = "";

function expiryText(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

function renderTransfer() {
  if (store.mode !== "guest") { navigate("home"); return; }
  const info = store.getTransferInfo();
  appEl.innerHTML = `
    <h2 class="screen-title">データ引き継ぎ</h2>
    <section class="card-panel">
      <p class="transfer-lead">
        引き継ぎコードを発行すると、今のゲストデータ（コイン ${state.coins} /
        プロトン ${state.protons} / カード ${ownedKinds()} 種）をサーバーに保存して、
        別の端末やブラウザでも続きから遊べます。ログインは不要です。
      </p>
      <div class="guest-note">
        ・コードをなくすと復旧できません。メモやスクリーンショットで控えてください。<br>
        ・コードを知られると、他人にあなたのデータを復元されてしまいます。人に教えないでください。<br>
        ・コードは<strong>1回限り</strong>です。復元に使うと、そのコードは無効になります。復元したあとは、新しいコードを手動で発行し直してください。<br>
        ・コードの有効期限は発行から180日です（未使用のコードのみ）。期限を過ぎると使えなくなります。<br>
        ・保存されるのは発行した時点のデータです。進捗が進んだら再発行してください（古いコードは使えなくなります）。
      </div>
      ${info ? `
      <p class="transfer-label">発行済みコード（有効期限: ${expiryText(info.expiresAt)}）</p>
      <div class="transfer-code-row">
        <code class="transfer-code" id="transfer-code">${escapeHtml(info.code)}</code>
        <button class="ghost-button" id="transfer-copy">コピー</button>
      </div>` : ""}
      <p><button class="primary-button" id="transfer-issue">
        ${info ? "最新のデータで再発行する" : "引き継ぎコードを発行する"}
      </button></p>
      ${transferMessage ? `<p class="transfer-message">${escapeHtml(transferMessage)}</p>` : ""}
    </section>
    <section class="card-panel">
      <p class="transfer-label">コードでデータを復元する</p>
      <p class="transfer-lead">
        別の端末で発行したコードを入力すると、その時点のデータに戻ります。
        今このブラウザにあるゲストデータは上書きされます。
        コードは1回限りで、復元が終わると使えなくなります
        （確認画面でキャンセルした場合は、コードは有効なままです）。
      </p>
      ${store.getTransferRecoveryData() ? `
      <div class="guest-note">
        前回の復元データがこのブラウザに残っています。
        コードは使用済みですが、下のボタンでそのデータを再び反映できます。
        <p><button class="primary-button" id="transfer-recovery">残っている復元データを反映する</button></p>
      </div>` : ""}
      <div class="transfer-code-row">
        <input class="transfer-input" id="transfer-input" type="text"
          placeholder="MUGI-XXXX-XXXX-XXXX-XXXX" autocomplete="off"
          autocapitalize="characters" spellcheck="false">
        <button class="primary-button" id="transfer-restore">復元する</button>
      </div>
      <p class="transfer-error" id="transfer-error"></p>
    </section>
    <p><button class="ghost-button" data-go="home">ホームに戻る</button></p>`;

  document.getElementById("transfer-copy")?.addEventListener("click", async () => {
    const code = document.getElementById("transfer-code").textContent;
    try {
      await navigator.clipboard.writeText(code);
      transferMessage = "コードをコピーしました。";
    } catch {
      transferMessage = "コピーできませんでした。コードを長押し・選択してコピーしてください。";
    }
    renderTransfer();
  });

  document.getElementById("transfer-issue").addEventListener("click", async (ev) => {
    ev.target.disabled = true;
    ev.target.textContent = "発行中…";
    try {
      const issued = await store.issueTransferCode();
      transferMessage =
        `コードを発行しました（有効期限: ${expiryText(issued.expiresAt)}、1回限り）。必ず控えてください。`;
    } catch (e) {
      transferMessage = e.message;
    }
    renderTransfer();
  });

  document.getElementById("transfer-recovery")?.addEventListener("click", async (ev) => {
    const payload = store.getTransferRecoveryData();
    if (!payload) { renderTransfer(); return; }
    if (!confirm("残っている復元データで、今のゲストデータを上書きします。よろしいですか？")) return;
    ev.target.disabled = true;
    try {
      store.applyRestoredGuestData(payload);
      await refreshState();
      transferMessage =
        "データを復元しました。新しい引き継ぎコードを発行してね！";
    } catch (e) {
      transferMessage =
        "反映に失敗しました。復元データはこのブラウザに残っているので、もう一度試してください。（" + e.message + "）";
    }
    renderTransfer();
  });

  document.getElementById("transfer-restore").addEventListener("click", async (ev) => {
    const code = document.getElementById("transfer-input").value.trim();
    const errorEl = document.getElementById("transfer-error");
    if (!code) { errorEl.textContent = "コードを入力してください。"; return; }
    ev.target.disabled = true;
    ev.target.textContent = "確認中…";
    try {
      // 第1段階: 概要だけ取得（消費しない）。キャンセルしてもコードは有効。
      const { summary } = await store.peekTransferData(code);
      const ok = confirm(
        `コードのデータ（コイン ${summary.coins} / プロトン ${summary.protons} / ` +
        `カード ${summary.card_kinds} 種）で、今のゲストデータを上書きします。\n` +
        `コードは1回限りで、復元すると使えなくなります。よろしいですか？`);
      if (!ok) {
        errorEl.textContent = "復元をキャンセルしました。コードはまだ使えます。";
        ev.target.disabled = false;
        ev.target.textContent = "復元する";
        return;
      }
      // 第2段階: 承認後に初めて消費する。完了まで画面を閉じないよう案内する。
      ev.target.textContent = "復元中…（画面を閉じないでください）";
      const { payload } = await store.consumeTransferData(code);
      try {
        store.applyRestoredGuestData(payload);
      } catch (e) {
        // コードは消費済みだが payload は保険キーに残っている
        await refreshState().catch(() => {});
        transferMessage =
          "コードは使用済みになりましたが、データの反映に失敗しました。" +
          "復元データはこのブラウザに残っているので、「残っている復元データを反映する」からもう一度試してください。";
        renderTransfer();
        return;
      }
      await refreshState();
      transferMessage =
        "データを復元しました。使用したコードは無効になりました。" +
        "新しい引き継ぎコードを発行してね！";
      renderTransfer();
    } catch (e) {
      errorEl.textContent = e.message;
      ev.target.disabled = false;
      ev.target.textContent = "復元する";
    }
  });

  appEl.querySelectorAll("[data-go]").forEach((btn) =>
    btn.addEventListener("click", () => navigate(btn.dataset.go)));
}

// ---------- 遷移 ----------
const SCREENS = {
  home: renderHome,
  calc: renderCalc,
  knowledge: () => renderKnowledge("basic"),
  exam: renderExam,
  "knowledge-exam": () => renderKnowledge("exam"),
  gacha: () => renderGacha(),
  collection: renderCollection,
  transfer: renderTransfer,
  teacher: renderTeacher,
};

function navigate(screen) {
  if (needsClassSelection()) {
    currentScreen = "class";
    renderClassSelect(true);
    return;
  }
  if (quiz?.enterHandler) document.removeEventListener("keydown", quiz.enterHandler);
  quiz = null; // 途中離脱では獲得予定コインは付与されない
  calcTheme = null; // 遷移したらテーマ選択から
  currentScreen = screen;
  navEl.querySelectorAll("[data-nav]").forEach((btn) =>
    btn.classList.toggle("active", btn.dataset.nav === screen));
  SCREENS[screen]();
}

navEl.querySelectorAll("[data-nav]").forEach((btn) =>
  btn.addEventListener("click", () => navigate(btn.dataset.nav)));

// ログイン直後にゲストデータが残っていたら引き継ぎを提案する（初回のみ・上限付きRPC）
async function maybeMigrateGuestData() {
  if (store.mode !== "user") return;
  const guest = peekGuestData();
  if (!guest) return;
  const ok = confirm(
    "ゲストモードのデータ（カードやコイン）がこのブラウザに残っています。" +
    "アカウントに引き継ぎますか？引き継ぎは1回だけできます。"
  );
  if (!ok) return;
  try {
    const { error } = await getSupabase().rpc("migrate_guest_data", {
      p_payload: {
        coins: guest.coins,
        protons: guest.protons,
        ownedCards: guest.ownedCards,
      },
    });
    if (error) throw error;
    clearGuestData();
    alert("ゲストデータを引き継ぎました。");
  } catch (e) {
    alert("引き継ぎに失敗しました: " + e.message);
  }
}

async function init() {
  try {
    catalog = await loadCatalog();
    store = await createStore();
    await maybeMigrateGuestData();
    await refreshState();
    navigate("home");
  } catch (e) {
    appEl.innerHTML = `<p class="error-note">読み込みに失敗しました: ${escapeHtml(e.message)}</p>`;
  }
}

init();
