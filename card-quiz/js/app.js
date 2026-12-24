// 画面遷移（フェーズ2）。
// ホーム / 計算問題（テーマ→レベル→出題）/ 知識問題（単元→出題）/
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
function unitAccuracy(category, unit, level = null) {
  const row = (state.accuracyByUnit || []).find((r) =>
    r.category === category && r.unit === unit &&
    (level === null || r.level === level));
  if (!row || !row.answered) return null;
  return Math.round((row.correct / row.answered) * 100);
}

function accuracyBadge(category, unit, level = null) {
  const pct = unitAccuracy(category, unit, level);
  return pct === null ? "" : ` ・ 正答率 ${pct}%（直近20問）`;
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
      ${isGuest ? `
        <div class="guest-note">
          ゲストのデータはこのブラウザだけに保存されます。
          ブラウザのデータを消したり、別の端末で開いたりすると引き継げません。
          学校アカウントでログインすると、進捗をサーバーに保存できます。
        </div>
        <p><button class="primary-button" id="login-btn">学校アカウントでログイン</button></p>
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
        <span class="menu-title">知識問題</span>
        <span class="menu-desc">化学基礎・化学の単元別クイズ（10問）</span>
      </button>
      <button class="menu-button menu-gacha" data-go="gacha">
        <span class="menu-title">ガチャ</span>
        <span class="menu-desc">100コインでカード1枚（N60% / R28% / SR10% / UR2%）</span>
      </button>
      <button class="menu-button menu-collection" data-go="collection">
        <span class="menu-title">コレクション</span>
        <span class="menu-desc">集めたカードを見る（${ownedKinds()} / ${catalog.cards.length} 種）</span>
      </button>
    </section>`;

  document.getElementById("login-btn")?.addEventListener("click", async () => {
    try { await signInWithGoogle(); }
    catch (e) { alert("ログインを開始できませんでした: " + e.message); }
  });
  document.getElementById("logout-btn")?.addEventListener("click", signOut);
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
          <div class="unit-meta">${level === 3 ? "5問" : "10問"} ・ 正解1問10コイン ・ 5問連続正解でボーナス${level * 20}コイン${accuracyBadge("calc", theme.id, level)}</div>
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

// ---------- 知識問題単元選択 ----------
let knowledgeSubject = "basic";
function renderKnowledge() {
  const units = catalog.units.filter((u) => u.subject === knowledgeSubject);
  appEl.innerHTML = `
    <h2 class="screen-title">知識問題</h2>
    <div class="tab-row">
      <button class="tab-button ${knowledgeSubject === "basic" ? "active" : ""}" data-subject="basic">化学基礎</button>
      <button class="tab-button ${knowledgeSubject === "chemistry" ? "active" : ""}" data-subject="chemistry">化学</button>
    </div>
    <div class="unit-list">
      ${units.map((u) => `
        <button class="unit-button" data-unit="${u.id}">
          <div class="unit-name">${escapeHtml(u.name)}</div>
          <div class="unit-desc">${escapeHtml(u.description)}</div>
          <div class="unit-meta">全${u.knowledgeCount}問から10問出題${accuracyBadge("knowledge", u.id)}</div>
        </button>`).join("")}
    </div>
    `;
  appEl.querySelectorAll("[data-unit]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const unit = catalog.units.find((u) => u.id === btn.dataset.unit);
      startKnowledgeQuiz(unit);
    }));
  appEl.querySelectorAll("[data-subject]").forEach((btn) =>
    btn.addEventListener("click", () => {
      knowledgeSubject = btn.dataset.subject;
      renderKnowledge();
    }));
}

// ---------- ガチャ ----------
let gachaTab = "coin"; // 'coin' | 'proton'（通貨ごとに画面を分ける）
function cardHtml(card, copies, clickable = false) {
  return `
    <div class="game-card rarity-${card.rarity}" ${clickable ? `data-card="${card.id}" role="button" tabindex="0"` : ""}
         style="background: linear-gradient(155deg, hsl(${card.hue ?? 210} 65% 30%) 0%, hsl(${card.hue ?? 210} 70% 16%) 55%, hsl(${((card.hue ?? 210) + 40) % 360} 65% 22%) 100%)">
      <span class="rarity">${card.rarity}</span>
      <div class="card-art"><img src="art/${card.id}.svg" alt="${escapeHtml(card.name)}のイラスト" loading="lazy"></div>
      <div class="card-name">${escapeHtml(card.name)}</div>
      <div class="card-symbol">${renderFormula(card.symbol)}</div>
      <div class="card-symbol">${escapeHtml(card.statLabel || "")} ${renderFormula(card.statValue || "")}</div>
      ${copies ? `<span class="copies">×${copies}/4</span>` : ""}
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
      ${cardHtml(card, copies)}
      <p class="card-fact">${renderFormula(card.fact || "")}</p>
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
      ${isCoin ? `
        <p><strong>100コイン</strong>でカード1枚<br>
        排出率 N60% / R28% / SR10% / UR2%<br>
        所持コイン: ${state.coins}</p>
        <button class="primary-button" id="draw-btn" ${canDraw ? "" : "disabled"}>ガチャを引く</button>
      ` : `
        <p><strong>100プロトン</strong>でURカード1枚確定<br>
        所持4枚未満のURを優先して排出します<br>
        所持プロトン: ${state.protons}</p>
        <button class="primary-button" id="draw-btn" ${canDraw ? "" : "disabled"}>UR確定ガチャを引く</button>
      `}
      ${errorText ? `<p class="error-note">${escapeHtml(errorText)}</p>` : ""}
      <div class="gacha-result">${resultHtml}</div>
    </section>`;
  appEl.querySelectorAll("[data-tab]").forEach((btn) =>
    btn.addEventListener("click", () => { gachaTab = btn.dataset.tab; renderGacha(); }));
  document.getElementById("draw-btn")?.addEventListener("click", async () => {
    try {
      const result = isCoin ? await store.openPack() : await store.openUrPack();
      await refreshState();
      const card = catalog.cards.find((c) => c.id === result.cardId);
      const note = result.convertedProtons
        ? `<p>すでに4枚持っていたので、${result.convertedProtons}プロトンに変換されました。</p>`
        : `<p>${escapeHtml(card.fact || "")}</p>`;
      renderGacha(cardHtml(card, result.copies) + note);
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
    const count = value === "all"
      ? catalog.cards.length
      : catalog.cards.filter((c) => c.rarity === value).length;
    return `<button class="filter-button ${filterRarity === value ? "active" : ""}" data-rarity="${value}">${label}（${count}）</button>`;
  };
  const kindBtn = (value, label) => {
    const count = value === "all"
      ? catalog.cards.length
      : catalog.cards.filter((c) => c.kind === value).length;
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
              <span class="rarity">${card.rarity}</span>
              <div class="card-name">？？？</div>
              <div class="card-symbol">未所持</div>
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

async function startKnowledgeQuiz(unit) {
  appEl.innerHTML = `<p class="loading">問題を用意しています…</p>`;
  try {
    const { sessionId, questions } = await store.startKnowledge(unit.subject, unit.id);
    quiz = {
      kind: "knowledge", title: `知識問題：${unit.name}`,
      sessionId, questions, index: 0, streak: 0,
      pendingCoins: 0, bonusCoins: 0, correctCount: 0,
      retry: () => startKnowledgeQuiz(unit),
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
  quiz.pendingCoins += (result.isCorrect ? RULES.rewardCorrect : 0) + result.bonusCoins;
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
        <button class="primary-button" id="calc-submit">解答する</button>
      </div>
      <p class="quiz-hint">Enterキーで解答表示、もう一度Enterで次の問題へ。指数は 1.2×10^24 や 1.2e24 の形でも入力できます。</p>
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
  quiz.pendingCoins += (result.isCorrect ? RULES.rewardCorrect : 0) + result.bonusCoins;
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
    <h2 class="screen-title">結果</h2>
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

// ---------- 遷移 ----------
const SCREENS = {
  home: renderHome,
  calc: renderCalc,
  knowledge: renderKnowledge,
  gacha: () => renderGacha(),
  collection: renderCollection,
};

function navigate(screen) {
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
