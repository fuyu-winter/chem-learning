// データ層の抽象化。
// ログイン状態（Supabase）とゲスト状態（localStorage）で同じインターフェースを使う。
//
// 共通インターフェース:
//   store.mode            : 'guest' | 'user'
//   store.displayName     : 表示名（ゲストは「ゲスト」）
//   await store.getState(): { coins, protons, ownedCards: {cardId: copies},
//                             packsOpened, accuracy: {answered, correct} }
//   await store.openPack()   : { cardId, rarity, copies, convertedProtons, coins, protons }
//   await store.openUrPack() : 同上
//   store.signIn() / store.signOut()
//
// ゲストの抽選・判定はブラウザ側で行う（自分のデータだけなので改変できても実害なし）。
// ログイン時は抽選・残高変更をサーバー側 RPC（open_pack / open_ur_pack）で行う。

import { generateCalcQuiz, isCalcCorrect, parseCalcInput } from "./calc.js";
import {
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY,
  SCHOOL_DOMAIN_HINT,
  GUEST_STORAGE_KEY,
  GUEST_TRANSFER_CODE_KEY,
  GUEST_TRANSFER_RECOVERY_KEY,
} from "./config.js";

export const RULES = {
  initialCoins: 100,
  packCost: 100,
  urPackCostProtons: 100,
  maxCopiesPerCard: 4,
  rarityRates: { N: 60, R: 28, SR: 10, UR: 2 },
  surplusProtons: { N: 1, R: 3, SR: 10, UR: 30 },
  rewardCalcCorrect: 15,
  rewardKnowledgeFirstCorrect: 15,       // 日常学習用（基礎）の初正解
  rewardKnowledgeExamFirstCorrect: 20,   // 入試対策用（入試）の初正解
  rewardKnowledgeRepeatCorrect: 10,      // 正解済み（両レベル）
  streakBonusKnowledgeEvery: 5,
  streakBonusKnowledgeCoins: 10,
  streakBonusCalcEvery: 5,
  streakBonusCalcCoinsPerLevel: 20,
};

let catalog = null; // { cards, rules, units, calcThemes }

export async function loadCatalog() {
  if (catalog) return catalog;
  // デプロイ時（card-quiz/data/）とローカル開発時（../data/）の両方を試す
  for (const path of ["data/cards.json", "../data/cards.json"]) {
    try {
      const res = await fetch(path);
      if (res.ok) {
        catalog = await res.json();
        return catalog;
      }
    } catch { /* 次の候補へ */ }
  }
  throw new Error("カードデータ (cards.json) を読み込めませんでした");
}

// ---------- ゲスト（localStorage） ----------

function defaultGuestData() {
  return {
    version: 1,
    coins: RULES.initialCoins,
    protons: 0,
    ownedCards: {},
    answerHistory: [],
    correctKnowledgeIds: [], // 初めて正解した知識問題ID（コイン付与判定用）
    packsOpened: 0,
    createdAt: new Date().toISOString(),
  };
}

function loadGuestData() {
  try {
    const raw = localStorage.getItem(GUEST_STORAGE_KEY);
    if (!raw) return defaultGuestData();
    return { ...defaultGuestData(), ...JSON.parse(raw) };
  } catch {
    return defaultGuestData();
  }
}

function saveGuestData(data) {
  localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(data));
}

function drawRarity() {
  const roll = Math.random() * 100;
  if (roll < 60) return "N";
  if (roll < 88) return "R";
  if (roll < 98) return "SR";
  return "UR";
}

function pickRandom(list) {
  return list[Math.floor(Math.random() * list.length)];
}

// 単元/テーマ・レベル別の直近20問正答率（ゲスト用。ログイン時はRPC get_accuracy）
function guestAccuracyByUnit(history) {
  const groups = new Map();
  for (const a of history) {
    const key = [a.category, a.subject || "", a.unit, a.level || "",
      a.knowledgeLevel || ""].join("|");
    if (!groups.has(key)) {
      groups.set(key, {
        category: a.category, subject: a.subject || null,
        unit: a.unit, level: a.level || null,
        knowledge_level: a.knowledgeLevel || null, entries: [],
      });
    }
    groups.get(key).entries.push(a.isCorrect);
  }
  return [...groups.values()].map((g) => {
    const recent = g.entries.slice(-20);
    return {
      category: g.category, subject: g.subject, unit: g.unit, level: g.level,
      knowledge_level: g.knowledge_level,
      answered: recent.length,
      correct: recent.filter(Boolean).length,
    };
  });
}

class GuestStore {
  constructor() {
    this.mode = "guest";
    this.displayName = "ゲスト";
    this.data = loadGuestData();
    saveGuestData(this.data); // 初回訪問でもキーを作っておく
  }

  async getState() {
    const recent = this.data.answerHistory.slice(-20);
    return {
      coins: this.data.coins,
      protons: this.data.protons,
      ownedCards: { ...this.data.ownedCards },
      packsOpened: this.data.packsOpened,
      accuracy: {
        answered: recent.length,
        correct: recent.filter((a) => a.isCorrect).length,
      },
      accuracyByUnit: guestAccuracyByUnit(this.data.answerHistory),
      profile: null, // ゲストはクラス選択・先生画面なし
    };
  }

  applyDraw(card) {
    const before = this.data.ownedCards[card.id] || 0;
    let converted = 0;
    if (before >= RULES.maxCopiesPerCard) {
      converted = RULES.surplusProtons[card.rarity];
      this.data.protons += converted;
    } else {
      this.data.ownedCards[card.id] = before + 1;
    }
    this.data.packsOpened += 1;
    saveGuestData(this.data);
    return {
      cardId: card.id,
      rarity: card.rarity,
      copies: this.data.ownedCards[card.id] || RULES.maxCopiesPerCard,
      convertedProtons: converted,
      coins: this.data.coins,
      protons: this.data.protons,
    };
  }

  async openPack() {
    if (this.data.coins < RULES.packCost) throw new Error("コインが足りません");
    const { cards } = await loadCatalog();
    const rarity = drawRarity();
    const card = pickRandom(cards.filter((c) => c.rarity === rarity));
    this.data.coins -= RULES.packCost;
    return this.applyDraw(card);
  }

  async openUrPack() {
    if (this.data.protons < RULES.urPackCostProtons) {
      throw new Error("プロトンが足りません");
    }
    const { cards } = await loadCatalog();
    const urs = cards.filter((c) => c.rarity === "UR");
    const lacking = urs.filter(
      (c) => (this.data.ownedCards[c.id] || 0) < RULES.maxCopiesPerCard
    );
    const card = pickRandom(lacking.length ? lacking : urs);
    this.data.protons -= RULES.urPackCostProtons;
    return this.applyDraw(card);
  }

  // --- クイズ（ゲスト） ---
  // 知識問題は正解をブラウザに置かないため、匿名RPCでサーバーに問い合わせる。
  // 計算問題はブラウザ側で生成・判定する（自分のデータのみのため）。
  async startKnowledge(subject, unit, level = "basic") {
    const { data, error } = await getSupabase().rpc(
      "start_guest_knowledge_quiz",
      { p_subject: subject, p_unit: unit, p_level: level });
    if (error) throw error;
    this.guestSessions ??= new Map();
    this.guestSessions.set(data.session_id, {
      category: "knowledge", subject, unit, knowledgeLevel: level,
      pendingCoins: 0,
      bonusCoins: 0, correctCount: 0, answeredCount: 0, claimed: false,
      firstCorrectIds: [], // 結果画面到達時に correctKnowledgeIds へ移す
    });
    return { sessionId: data.session_id, questions: data.questions };
  }

  async answerKnowledge(sessionId, questionId, choiceIndex) {
    const { data, error } = await getSupabase().rpc(
      "answer_guest_knowledge_question",
      { p_session: sessionId, p_question: questionId, p_choice: choiceIndex });
    if (error) throw error;
    const sess = this.guestSessions?.get(sessionId);
    const result = normalizeKnowledgeAnswer(data);
    if (sess) {
      sess.answeredCount += 1;
      if (result.isCorrect) sess.correctCount += 1;
      // 初正解は日常学習用15・入試対策用20コイン、正解済みは10コイン
      const alreadyCorrect =
        (this.data.correctKnowledgeIds || []).includes(questionId);
      result.isFirstCorrect = result.isCorrect && !alreadyCorrect;
      const firstCoins = sess.knowledgeLevel === "exam"
        ? RULES.rewardKnowledgeExamFirstCorrect
        : RULES.rewardKnowledgeFirstCorrect;
      result.earnedCoins = !result.isCorrect ? 0
        : result.isFirstCorrect
          ? firstCoins
          : RULES.rewardKnowledgeRepeatCorrect;
      // 初正解の記録は結果画面（claimCoins）まで確定しない。
      // 途中離脱した挑戦では初正解を消費しないため。
      if (result.isFirstCorrect && sess.firstCorrectIds) {
        sess.firstCorrectIds.push({
          id: questionId,
          adjust: firstCoins - RULES.rewardKnowledgeRepeatCorrect,
        });
      }
      sess.bonusCoins += result.bonusCoins;
      sess.pendingCoins += result.earnedCoins + result.bonusCoins;
      this.recordAnswer({
        category: "knowledge", subject: sess.subject, unit: sess.unit,
        knowledgeLevel: sess.knowledgeLevel || "basic",
        questionId, isCorrect: result.isCorrect,
      });
    }
    return result;
  }

  async startCalc(theme, level) {
    const questions = generateCalcQuiz(theme, level);
    const sessionId = `guest-calc-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    this.guestSessions ??= new Map();
    this.guestSessions.set(sessionId, {
      category: "calc", unit: theme, level, questions,
      answered: new Set(), streak: 0, pendingCoins: 0,
      bonusCoins: 0, correctCount: 0, answeredCount: 0, claimed: false,
    });
    return {
      sessionId,
      questions: questions.map((q) => ({
        category: q.category, prompt: q.prompt, unit: q.unit,
        reference: q.reference ?? null,
      })),
    };
  }

  async answerCalc(sessionId, index, inputText) {
    const sess = this.guestSessions?.get(sessionId);
    if (!sess) throw new Error("セッションが見つかりません");
    if (sess.answered.has(index)) throw new Error("すでに回答済みです");
    const q = sess.questions[index];
    const value = parseCalcInput(inputText);
    if (!Number.isFinite(value)) {
      throw new Error("答えを数値として読み取れませんでした。入力し直してください");
    }
    sess.answered.add(index);
    const isCorrect = isCalcCorrect(value, q.answerValue);
    sess.streak = isCorrect ? sess.streak + 1 : 0;
    let bonusCoins = 0;
    if (isCorrect && sess.streak >= RULES.streakBonusCalcEvery) {
      bonusCoins = sess.level * RULES.streakBonusCalcCoinsPerLevel;
      sess.streak = 0;
    }
    sess.answeredCount += 1;
    if (isCorrect) sess.correctCount += 1;
    sess.bonusCoins += bonusCoins;
    sess.pendingCoins += (isCorrect ? RULES.rewardCalcCorrect : 0) + bonusCoins;
    this.recordAnswer({
      category: "calc", unit: sess.unit, level: sess.level, isCorrect,
    });
    return {
      isCorrect, correctAnswerText: q.correctAnswerText,
      explanation: q.explanation, bonusCoins, currentStreak: sess.streak,
      earnedCoins: isCorrect ? RULES.rewardCalcCorrect : 0,
    };
  }

  // 結果画面到達時に一度だけ pending コインを残高へ移す
  async claimCoins(sessionId) {
    const sess = this.guestSessions?.get(sessionId);
    if (!sess) throw new Error("セッションが見つかりません");
    if (!sess.claimed) {
      sess.claimed = true;
      if (sess.category === "knowledge" && sess.firstCorrectIds) {
        const known = new Set(this.data.correctKnowledgeIds || []);
        for (const entry of sess.firstCorrectIds) {
          // 旧形式（ID文字列）にも対応する
          const qid = typeof entry === "string" ? entry : entry.id;
          const adjust = typeof entry === "string" ? 5 : entry.adjust;
          if (known.has(qid)) {
            // 別セッションで先に初正解を受け取っていた分は10コインに調整
            sess.pendingCoins = Math.max(sess.pendingCoins - adjust, 0);
          } else {
            known.add(qid);
          }
        }
        this.data.correctKnowledgeIds = [...known];
      }
      this.data.coins += sess.pendingCoins;
      saveGuestData(this.data);
    }
    return {
      earnedCoins: sess.pendingCoins, bonusCoins: sess.bonusCoins,
      correctCount: sess.correctCount, answeredCount: sess.answeredCount,
      coins: this.data.coins,
    };
  }

  recordAnswer(entry) {
    this.data.answerHistory.push({ ...entry, answeredAt: new Date().toISOString() });
    saveGuestData(this.data);
  }

  // --- データ引き継ぎコード（ゲストのみ） ---
  // サーバーには検証済みデータとコードのハッシュだけを保存する。
  // 発行済みコードはこのブラウザに保持し、再発行時に旧コードを失効させる。
  getTransferInfo() {
    try {
      const raw = localStorage.getItem(GUEST_TRANSFER_CODE_KEY);
      if (!raw) return null;
      const info = JSON.parse(raw);
      if (!info || typeof info !== "object" ||
          typeof info.code !== "string" || !info.code ||
          typeof info.expiresAt !== "string" || !info.expiresAt) {
        return null;
      }
      return { code: info.code, expiresAt: info.expiresAt };
    } catch {
      return null;
    }
  }

  saveTransferInfo(code, expiresAt) {
    localStorage.setItem(
      GUEST_TRANSFER_CODE_KEY,
      JSON.stringify({ code, expiresAt }));
  }

  async issueTransferCode() {
    const previous = this.getTransferInfo()?.code || null;
    const { data, error } = await getSupabase().rpc(
      "issue_guest_transfer_code",
      {
        p_payload: {
          version: 1,
          coins: this.data.coins,
          protons: this.data.protons,
          ownedCards: this.data.ownedCards,
          correctKnowledgeIds: this.data.correctKnowledgeIds || [],
          answerHistory: this.data.answerHistory,
          packsOpened: this.data.packsOpened,
          createdAt: this.data.createdAt,
        },
        p_previous_code: previous,
      });
    if (error) throw new Error(transferErrorMessage(error.message));
    this.saveTransferInfo(data.code, data.expires_at);
    return { code: data.code, expiresAt: data.expires_at };
  }

  clearTransferInfo() {
    try { localStorage.removeItem(GUEST_TRANSFER_CODE_KEY); } catch { /* 無視 */ }
  }

  // 復元の第1段階: 概要だけ取得する（コードは消費されない。
  // 確認ダイアログでキャンセルしてもコードは有効なまま）
  async peekTransferData(code) {
    const { data, error } = await getSupabase().rpc(
      "peek_guest_transfer_code", { p_code: code });
    if (error) throw new Error(transferErrorMessage(error.message));
    if (data?.error) throw new Error(transferErrorMessage(data.error));
    return { summary: data.summary, expiresAt: data.expires_at };
  }

  // 復元の第2段階: 上書き確認の承認後に呼ぶ。サーバー側で検証→行削除→
  // payload返却が原子的に行われ、コードは1回限りで無効になる。
  // 受け取った payload は反映前に保険キーへ保存する（反映失敗時の再反映用）。
  async consumeTransferData(code) {
    const { data, error } = await getSupabase().rpc(
      "consume_guest_transfer_code", { p_code: code });
    if (error) throw new Error(transferErrorMessage(error.message));
    if (data?.error) throw new Error(transferErrorMessage(data.error));
    if (!data?.payload) {
      throw new Error("復元データを受け取れませんでした。時間をおいてもう一度試してください。");
    }
    try {
      localStorage.setItem(
        GUEST_TRANSFER_RECOVERY_KEY, JSON.stringify(data.payload));
    } catch { /* 保険保存に失敗しても、この場の反映は続行する */ }
    return { payload: data.payload };
  }

  // 反映に失敗して保険キーに残った payload（あれば）
  getTransferRecoveryData() {
    try {
      const raw = localStorage.getItem(GUEST_TRANSFER_RECOVERY_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  applyRestoredGuestData(payload) {
    const restored = {
      ...defaultGuestData(),
      coins: payload.coins ?? RULES.initialCoins,
      protons: payload.protons ?? 0,
      ownedCards: payload.ownedCards || {},
      correctKnowledgeIds: payload.correctKnowledgeIds || [],
      answerHistory: payload.answerHistory || [],
      packsOpened: payload.packsOpened ?? 0,
      createdAt: payload.createdAt || new Date().toISOString(),
    };
    // 保存と読み戻し確認が終わるまで this.data と保険キーは触らない
    saveGuestData(restored);
    const check = loadGuestData();
    if (check.coins !== restored.coins ||
        check.protons !== restored.protons ||
        check.packsOpened !== restored.packsOpened) {
      throw new Error("復元データの保存を確認できませんでした。");
    }
    this.data = restored;
    // 使用済みコード・復元前の発行済みコード表示は残さない
    this.clearTransferInfo();
    try { localStorage.removeItem(GUEST_TRANSFER_RECOVERY_KEY); } catch { /* 無視 */ }
  }
}

function transferErrorMessage(message) {
  const m = String(message || "");
  if (m.includes("invalid transfer code")) {
    return "コードが正しくないか、すでに使用されています。コードは1回限りです。入力ミスがないか確認してください。";
  }
  if (m.includes("transfer code expired")) {
    return "このコードは有効期限（発行から180日）が切れているか、すでに使用されています。";
  }
  if (m.includes("too many attempts")) {
    return "試行回数が多いため、しばらく待ってからもう一度試してください。";
  }
  if (m.includes("out of range") || m.includes("too large") ||
      m.includes("invalid")) {
    return "データの内容が上限を超えているため、コードを発行できませんでした。";
  }
  return "通信に失敗しました。時間をおいてもう一度試してください。（" + m + "）";
}

// ---------- ログイン（Supabase） ----------

class UserStore {
  constructor(client, user) {
    this.mode = "user";
    this.client = client;
    this.user = user;
    this.displayName =
      user.user_metadata?.full_name || user.user_metadata?.name || user.email;
  }

  async getState() {
    const [{ data: state, error: e1 }, { data: owned, error: e2 }, { data: acc },
           { data: profile, error: e3 }] =
      await Promise.all([
        this.client.from("player_state").select("*").eq("user_id", this.user.id).single(),
        this.client.from("owned_cards").select("card_id, copies").eq("user_id", this.user.id),
        this.client.rpc("get_accuracy"),
        this.client.from("profiles")
          .select("display_name, role, class_name").eq("id", this.user.id).single(),
      ]);
    if (e1) throw e1;
    if (e2) throw e2;
    if (e3) throw e3;
    const ownedCards = {};
    for (const row of owned || []) ownedCards[row.card_id] = row.copies;
    return {
      coins: state.coins,
      protons: state.protons,
      ownedCards,
      packsOpened: state.packs_opened,
      accuracy: acc?.overall || { answered: 0, correct: 0 },
      accuracyByUnit: acc?.by_unit || [],
      profile: profile
        ? { displayName: profile.display_name, role: profile.role,
            className: profile.class_name }
        : null,
    };
  }

  async openPack() {
    const { data, error } = await this.client.rpc("open_pack");
    if (error) throw error;
    return normalizeRpcDraw(data);
  }

  async openUrPack() {
    const { data, error } = await this.client.rpc("open_ur_pack");
    if (error) throw error;
    return normalizeRpcDraw(data);
  }

  // --- クイズ（ログイン） ---
  // 知識問題はRPC、計算問題はEdge Function（calc-quiz）で生成・判定する。
  async startKnowledge(subject, unit, level = "basic") {
    const { data, error } = await this.client.rpc(
      "start_knowledge_quiz",
      { p_subject: subject, p_unit: unit, p_level: level });
    if (error) throw error;
    return { sessionId: data.session_id, questions: data.questions };
  }

  async answerKnowledge(sessionId, questionId, choiceIndex) {
    const { data, error } = await this.client.rpc(
      "answer_knowledge_question",
      { p_session: sessionId, p_question: questionId, p_choice: choiceIndex });
    if (error) throw error;
    return normalizeKnowledgeAnswer(data);
  }

  async startCalc(theme, level) {
    const { data, error } = await this.client.functions.invoke("calc-quiz", {
      body: { action: "start", theme, level },
    });
    if (error) throw error;
    if (data?.error) throw new Error(data.error);
    return { sessionId: data.session_id, questions: data.questions };
  }

  async answerCalc(sessionId, index, inputText) {
    const { data, error } = await this.client.functions.invoke("calc-quiz", {
      body: { action: "answer", session_id: sessionId, index, input: inputText },
    });
    if (error) throw error;
    if (data?.error) throw new Error(data.error);
    return {
      isCorrect: data.is_correct,
      correctAnswerText: data.correct_answer_text,
      explanation: data.explanation,
      bonusCoins: data.bonus_coins,
      currentStreak: data.current_streak,
      earnedCoins: data.earned_coins ?? (data.is_correct ? RULES.rewardCalcCorrect : 0),
    };
  }

  async claimCoins(sessionId) {
    const { data, error } = await this.client.rpc(
      "claim_session_coins", { p_session: sessionId });
    if (error) throw error;
    return {
      earnedCoins: data.earned_coins, bonusCoins: data.bonus_coins,
      correctCount: data.correct_count, answeredCount: data.answered_count,
      coins: data.coins,
    };
  }

  // クラス初回選択・変更（形式はサーバー側RPCで検証）
  async setMyClass(className) {
    const { data, error } = await this.client.rpc(
      "set_my_class", { p_class: className });
    if (error) throw error;
    return data.class_name;
  }

  // 先生用ダッシュボード集計（teacher のみ。非先生はサーバーが例外を返す）
  async teacherDashboard(className = null) {
    const { data, error } = await this.client.rpc(
      "teacher_dashboard", { p_class: className });
    if (error) throw error;
    return data;
  }

  async teacherStudentDetail(userId) {
    const { data, error } = await this.client.rpc(
      "teacher_student_detail", { p_user: userId });
    if (error) throw error;
    return data;
  }
}

function normalizeKnowledgeAnswer(data) {
  return {
    isCorrect: data.is_correct,
    correctIndex: data.correct_index,
    explanation: data.explanation,
    bonusCoins: data.bonus_coins,
    currentStreak: data.current_streak,
    earnedCoins: data.earned_coins ?? 0,
    isFirstCorrect: data.is_first_correct ?? false,
  };
}

function normalizeRpcDraw(data) {
  return {
    cardId: data.card_id,
    rarity: data.rarity,
    copies: data.copies,
    convertedProtons: data.converted_protons,
    coins: data.coins,
    protons: data.protons,
  };
}

// ---------- 初期化 ----------

let supabaseClient = null;
export function getSupabase() {
  if (!supabaseClient) {
    supabaseClient = window.supabase.createClient(
      SUPABASE_URL,
      SUPABASE_PUBLISHABLE_KEY
    );
  }
  return supabaseClient;
}

export async function createStore() {
  const client = getSupabase();
  const { data } = await client.auth.getSession();
  if (data.session?.user) {
    return new UserStore(client, data.session.user);
  }
  return new GuestStore();
}

export async function signInWithGoogle() {
  const client = getSupabase();
  const options = { redirectTo: location.href.split("?")[0].split("#")[0] };
  if (SCHOOL_DOMAIN_HINT) options.queryParams = { hd: SCHOOL_DOMAIN_HINT };
  const { error } = await client.auth.signInWithOAuth({
    provider: "google",
    options,
  });
  if (error) throw error;
}

export async function signOut() {
  await getSupabase().auth.signOut();
  location.reload();
}

// ゲストデータが残っているか（ログイン直後の引き継ぎ提案用）
export function peekGuestData() {
  try {
    const raw = localStorage.getItem(GUEST_STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    const hasProgress =
      Object.keys(data.ownedCards || {}).length > 0 ||
      (data.answerHistory || []).length > 0;
    return hasProgress ? data : null;
  } catch {
    return null;
  }
}

export function clearGuestData() {
  localStorage.removeItem(GUEST_STORAGE_KEY);
}
