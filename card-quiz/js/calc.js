// ============================================================
// このファイルは生成物です。直接編集しないでください。
// 正本: supabase/functions/_shared/calc.js
// 再生成: node scripts/sync-calc.mjs
// ============================================================

// 化学カードクイズ 計算問題生成ロジック（共通モジュール）
//
// 試作品（Muse Space「化学カードクイズ（試作品）」
// server/src/questions.ts の計算生成部分 + game-data.ts の SUBSTANCES /
// RULES の計算関連定数）を、素の ESM JavaScript に移植したもの。
// 依存なしで、ブラウザ（ゲストモード）と Deno Edge Function
// （supabase/functions/calc-quiz）の両方から import できる。
//
// 正本はこのファイル（supabase/functions/_shared/calc.js）。
// フロント用の card-quiz/js/calc.js は scripts/sync-calc.mjs で生成する
// コピーなので、直接編集しないこと。
//
// テーマ4種（amount=物質量 / concentration=溶液の濃度 /
// stoichiometry=化学反応式の量的関係 / acid-base=酸と塩基の反応）×
// レベル1-3。1セッションはレベル3が5問、それ以外は10問。
//
// 出題ルール（試作品仕様のまま）:
// - 数値は毎回ランダム化し、答え・問題文の数値は循環小数にならない
//   きれいな値だけを使う（生成器ごとに候補値を厳選している）。
// - 物質量・溶液の濃度・量的関係では reference に標準状態のモル体積
//   22.4 L/mol、アボガドロ定数 6.0×10^23^ /mol（有効数字2桁、計算にも
//   この値を使う）、問題文に登場する元素の原子量を常時表示する。
// - 科学的記数法の係数は1以上10未満に正規化し、有効数字2桁で表す。
// - レベル2-3ではモル質量を問題文に表示せず、原子量から求めさせる
//   （レベル1は表示可。モル質量・分子量・式量自体を問う問題は
//   物質量レベル1のみ）。酸と塩基レベル2-3でモル質量計算が必要な
//   問題では reference に原子量を表示する。
// - 物質量のレベル構成: L1=1段階の換算＋分子量/式量/モル質量問題、
//   L2=L1からモル質量問題を除いたもの（モル質量非表示）、
//   L3=2段階の換算。溶液の濃度L3に溶解度の問題は含めない。
// - 化学式・指数は ~2~（下付き）/ ^23^（上付き）マーカー形式。
//   表示側で <sub> / <sup> に変換する。
//
// 公開API:
//   generateCalcQuiz(theme, level) -> CalcQuestion[]
//   parseCalcInput(text) -> number（解釈できなければ NaN）
//   isCalcCorrect(input, answer) -> boolean
//   定数: CALC_THEMES / CALC_RULES / MOLAR_VOLUME / AVOGADRO /
//         ATOMIC_WEIGHTS / fmt / molarMassOf / calcAvailableForUnit
//
// @typedef {object} CalcQuestion
// @property {string} category 分類名（例: "物質量", "pH", "中和滴定"）
// @property {string} prompt 問題文（~2~ / ^23^ マーカー入り）
// @property {string|null} unit 答えの単位（無次元・pH等は null）
// @property {string|null} reference 定数・原子量の表示テキスト（無ければ null）
// @property {number} answerValue 正解の数値
// @property {string} correctAnswerText 正解の表示テキスト（単位付き）
// @property {string} explanation 解説（途中式付き）

/** 計算問題テーマ（id は試作品・cards.json の calcThemes と同一）。 */
export const CALC_THEMES = ["amount", "concentration", "stoichiometry", "acid-base"];

/**
 * 計算問題の報酬ルール（試作品 game-data.ts の RULES より）。
 * 正解1問15コイン。5問連続正解でレベル×20コインのボーナス
 * （獲得後は連続カウントを0に戻し、同セッションで再獲得可）。
 * コインは回答中は pending として積み、結果画面でまとめて付与する。
 */
export const CALC_RULES = Object.freeze({
  questionsPerQuiz: 10,
  questionsPerQuizLevel3: 5,
  rewardCorrect: 15,
  streakBonusEvery: 5,
  streakBonusCoinsPerLevel: 20,
});

// 物質データ（試作品 game-data.ts の SUBSTANCES。モル質量は
// ATOMIC_WEIGHTS の原子量と一致する値）。
const SUBSTANCES = [
  { name: "水", formula: "H~2~O", molarMass: 18 },
  { name: "二酸化炭素", formula: "CO~2~", molarMass: 44 },
  { name: "酸素", formula: "O~2~", molarMass: 32 },
  { name: "メタン", formula: "CH~4~", molarMass: 16 },
  { name: "アンモニア", formula: "NH~3~", molarMass: 17 },
  { name: "塩化ナトリウム", formula: "NaCl", molarMass: 58.5 },
  { name: "炭酸カルシウム", formula: "CaCO~3~", molarMass: 100 },
  { name: "グルコース", formula: "C~6~H~12~O~6~", molarMass: 180 },
  { name: "水酸化ナトリウム", formula: "NaOH", molarMass: 40 },
  { name: "硫酸", formula: "H~2~SO~4~", molarMass: 98 },
  { name: "塩化水素", formula: "HCl", molarMass: 36.5 },
  { name: "銅", formula: "Cu", molarMass: 64 },
  { name: "亜鉛", formula: "Zn", molarMass: 65 },
  { name: "鉄", formula: "Fe", molarMass: 56 },
  { name: "アルミニウム", formula: "Al", molarMass: 27 },
  { name: "エタノール", formula: "C~2~H~5~OH", molarMass: 46 },
];

function randInt(min, max) {
  return min + Math.floor(Math.random() * (max - min + 1));
}

function pick(arr) {
  const item = arr[randInt(0, arr.length - 1)];
  if (item === undefined) throw new Error("pick from empty array");
  return item;
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randInt(0, i);
    const tmp = a[i];
    a[i] = a[j];
    a[j] = tmp;
  }
  return a;
}

/** Format a number without trailing zeros. */
export function fmt(n) {
  return String(parseFloat(n.toFixed(6)));
}

// ---------------------------------------------------------------------------
// Constants and atomic weights (the rounded values used in high school).
// Every molar mass used below is consistent with these atomic weights, and
// the reference panel shows exactly these values.
// ---------------------------------------------------------------------------

export const MOLAR_VOLUME = 22.4; // L/mol at STP
export const AVOGADRO = 6.0; // x10^23 /mol（有効数字2桁）

/** Avogadro's constant as printed, keeping two significant figures ("6.0"). */
function fmtAvogadro() {
  return AVOGADRO.toFixed(1);
}

/**
 * Particle count in normalized scientific notation: the coefficient is
 * always at least 1 and below 10, at two significant figures matching
 * Avogadro's constant. The argument is the coefficient at 10^23, so
 * 0.60 becomes 6.0×10^22 and 12 becomes 1.2×10^24.
 */
function fmtParticleCount(coeffAt23) {
  let coefficient = coeffAt23;
  let exponent = 23;
  while (coefficient >= 10) {
    coefficient /= 10;
    exponent += 1;
  }
  while (coefficient > 0 && coefficient < 1) {
    coefficient *= 10;
    exponent -= 1;
  }
  // Rounding to two significant figures can itself reach 10 (e.g. 9.99),
  // which would break normalization, so carry once more if needed.
  coefficient = Number(coefficient.toPrecision(2));
  if (coefficient >= 10) {
    coefficient /= 10;
    exponent += 1;
  }
  return `${coefficient.toPrecision(2)}×10^${exponent}^`;
}

export const ATOMIC_WEIGHTS = {
  H: 1.0, C: 12, N: 14, O: 16, Na: 23, Mg: 24, Al: 27, S: 32,
  Cl: 35.5, K: 39, Ca: 40, Fe: 56, Cu: 64, Zn: 65,
};

function fmtAtomic(symbol) {
  const w = ATOMIC_WEIGHTS[symbol];
  if (w === undefined) return symbol;
  return symbol === "H" ? "1.0" : fmt(w);
}

/** Parse a markup formula (H~2~O, Ca(OH)~2~, CH~3~COOH) into element counts. */
function formulaCounts(formula) {
  const plain = formula.replace(/~([^~]+)~/g, "$1").replace(/\^[^\^]+\^/g, "");
  const stack = [new Map()];
  let i = 0;
  while (i < plain.length) {
    const ch = plain[i];
    if (ch === "(") {
      stack.push(new Map());
      i++;
    } else if (ch === ")") {
      const top = stack.pop();
      i++;
      let num = "";
      while (i < plain.length && /[0-9]/.test(plain[i])) num += plain[i++];
      const mult = num ? parseInt(num, 10) : 1;
      const parent = stack[stack.length - 1];
      for (const [el, c] of top) parent.set(el, (parent.get(el) ?? 0) + c * mult);
    } else if (/[A-Z]/.test(ch)) {
      let symbol = ch;
      i++;
      if (i < plain.length && /[a-z]/.test(plain[i])) symbol += plain[i++];
      let num = "";
      while (i < plain.length && /[0-9]/.test(plain[i])) num += plain[i++];
      const count = num ? parseInt(num, 10) : 1;
      const current = stack[stack.length - 1];
      current.set(symbol, (current.get(symbol) ?? 0) + count);
    } else {
      i++;
    }
  }
  return stack[0];
}

/** Molar mass derived from the displayed atomic weights. */
export function molarMassOf(formula) {
  let total = 0;
  for (const [el, count] of formulaCounts(formula)) {
    total += (ATOMIC_WEIGHTS[el] ?? 0) * count;
  }
  return total;
}

/**
 * Explanation prefix deriving a molar mass from atomic weights, used when
 * the prompt does not print the molar mass (levels 2-3).
 */
function molarMassNote(formula, showMolarMass) {
  if (showMolarMass) return "";
  const parts = [];
  for (const [el, count] of formulaCounts(formula)) {
    parts.push(count > 1 ? `${fmtAtomic(el)}×${count}` : fmtAtomic(el));
  }
  return `${formula} のモル質量は原子量から ${parts.join(" ＋ ")} ＝ ${fmt(molarMassOf(formula))} g/mol です。\n`;
}

/** Prompt fragment printing a molar mass, only at level 1. */
function molarMassLabel(molarMass, showMolarMass) {
  return showMolarMass ? `、モル質量 ${fmt(molarMass)} g/mol` : "";
}

/** Element symbols appearing in a prompt, in order of first appearance. */
function scanElements(prompt) {
  const cleaned = prompt
    .replace(/mol\/L|g\/mol|L\/mol|g\/L|mL|pH/g, " ")
    .replace(/~[^~]+~/g, " ")
    .replace(/\^[^\^]+\^/g, " ");
  const found = [];
  for (const m of cleaned.matchAll(/[A-Z][a-z]?/g)) {
    const symbol = m[0];
    if (symbol in ATOMIC_WEIGHTS && !found.includes(symbol)) found.push(symbol);
  }
  return found;
}

function atomicWeightsText(prompt) {
  const elements = scanElements(prompt);
  if (elements.length === 0) return "";
  return `原子量：${elements.map((el) => `${el}＝${fmtAtomic(el)}`).join("、")}`;
}

/** Reference panel text for one calculation question. */
function referenceFor(themeId, level, q) {
  const atomic = atomicWeightsText(q.prompt);
  if (themeId === "amount" || themeId === "concentration" || themeId === "stoichiometry") {
    const lines = [
      `標準状態のモル体積：${fmt(MOLAR_VOLUME)} L/mol`,
      `アボガドロ定数：${fmtAvogadro()}×10^23^ /mol`,
    ];
    if (atomic) lines.push(atomic);
    return lines.join("\n");
  }
  // 酸と塩基: atomic weights only when a molar mass must be derived.
  if (level >= 2 && q.needsAtomicWeights && atomic) return atomic;
  return null;
}

const MOL_CHOICES = [0.1, 0.2, 0.25, 0.4, 0.5, 0.75, 1.0, 1.5, 2.0, 2.5, 3.0];

// --- 1. mass <-> amount ----------------------------------------------------

function massToMol(opts) {
  const s = pick(SUBSTANCES);
  const mol = pick(MOL_CHOICES);
  const mass = mol * s.molarMass;
  return {
    kind: "calc", category: "物質量",
    prompt: `${s.name}（${s.formula}${molarMassLabel(s.molarMass, opts.showMolarMass)}）が ${fmt(mass)} g ある。物質量は何 mol か。`,
    unit: "mol", choices: null, answerValue: mol, answerChoice: null,
    correctAnswerText: `${fmt(mol)} mol`,
    explanation: `${molarMassNote(s.formula, opts.showMolarMass)}物質量（mol）＝ 質量（g）÷ モル質量（g/mol）\n＝ ${fmt(mass)} ÷ ${fmt(s.molarMass)} ＝ ${fmt(mol)} mol`,
  };
}

function molToMass(opts) {
  const s = pick(SUBSTANCES);
  const mol = pick(MOL_CHOICES);
  const mass = mol * s.molarMass;
  return {
    kind: "calc", category: "物質量",
    prompt: `${s.name}（${s.formula}${molarMassLabel(s.molarMass, opts.showMolarMass)}）${fmt(mol)} mol の質量は何 g か。`,
    unit: "g", choices: null, answerValue: mass, answerChoice: null,
    correctAnswerText: `${fmt(mass)} g`,
    explanation: `${molarMassNote(s.formula, opts.showMolarMass)}質量（g）＝ 物質量（mol）× モル質量（g/mol）\n＝ ${fmt(mol)} × ${fmt(s.molarMass)} ＝ ${fmt(mass)} g`,
  };
}

// --- 2. particle count -----------------------------------------------------

function molToParticles() {
  const s = pick(SUBSTANCES);
  const mol = pick([0.1, 0.2, 0.25, 0.5, 0.75, 1.0, 1.5, 2.0]);
  const coeff = mol * AVOGADRO;
  return {
    kind: "calc", category: "物質量",
    prompt: `${s.name}（${s.formula}）${fmt(mol)} mol に含まれる粒子の数は何個か。（答えは a×10^n^ 個の形で、a が1以上10未満になるように入力）`,
    unit: "個", choices: null, answerValue: coeff * 10 ** 23, answerChoice: null,
    correctAnswerText: `${fmtParticleCount(coeff)} 個`,
    explanation: `粒子数 ＝ 物質量（mol）× アボガドロ定数\n＝ ${fmt(mol)} × ${fmtAvogadro()}×10^23^ ＝ ${fmtParticleCount(coeff)} 個`,
  };
}

function particlesToMol() {
  const s = pick(SUBSTANCES);
  // Choose the amount first so the given particle count is a terminating
  // decimal with Avogadro's constant 6.0x10^23 /mol.
  const mol = pick([0.1, 0.2, 0.25, 0.5, 0.75, 1.0, 1.5, 2.0]);
  const coeff = mol * AVOGADRO;
  return {
    kind: "calc", category: "物質量",
    prompt: `${s.name}（${s.formula}）の粒子が ${fmtParticleCount(coeff)} 個ある。物質量は何 mol か。`,
    unit: "mol", choices: null, answerValue: mol, answerChoice: null,
    correctAnswerText: `${fmt(mol)} mol`,
    explanation: `物質量（mol）＝ 粒子数 ÷ アボガドロ定数\n＝ ${fmtParticleCount(coeff)} ÷ ${fmtAvogadro()}×10^23^ ＝ ${fmt(mol)} mol`,
  };
}

// --- 3. gas volume at STP --------------------------------------------------

const GASES = [
  { name: "酸素", formula: "O~2~", molarMass: 32 },
  { name: "水素", formula: "H~2~", molarMass: 2 },
  { name: "二酸化炭素", formula: "CO~2~", molarMass: 44 },
  { name: "窒素", formula: "N~2~", molarMass: 28 },
  { name: "メタン", formula: "CH~4~", molarMass: 16 },
  { name: "アンモニア", formula: "NH~3~", molarMass: 17 },
];

function molToGasVolume() {
  const s = pick(GASES);
  const mol = pick([0.25, 0.5, 0.75, 1.0, 1.5, 2.0]);
  const vol = mol * 22.4;
  return {
    kind: "calc", category: "気体の体積",
    prompt: `標準状態で ${s.name}（${s.formula}）${fmt(mol)} mol の体積は何 L か。`,
    unit: "L", choices: null, answerValue: vol, answerChoice: null,
    correctAnswerText: `${fmt(vol)} L`,
    explanation: `標準状態では気体 1 mol の体積は 22.4 L です。\n体積 ＝ ${fmt(mol)} mol × 22.4 L/mol ＝ ${fmt(vol)} L`,
  };
}

function gasVolumeToMol() {
  const s = pick(GASES);
  const mol = pick([0.25, 0.5, 0.75, 1.0, 1.5, 2.0]);
  const vol = mol * 22.4;
  return {
    kind: "calc", category: "気体の体積",
    prompt: `標準状態で ${s.name}（${s.formula}）が ${fmt(vol)} L ある。物質量は何 mol か。`,
    unit: "mol", choices: null, answerValue: mol, answerChoice: null,
    correctAnswerText: `${fmt(mol)} mol`,
    explanation: `標準状態では気体 1 mol の体積は 22.4 L です。\n物質量 ＝ ${fmt(vol)} L ÷ 22.4 L/mol ＝ ${fmt(mol)} mol`,
  };
}

// --- 4. molar concentration ------------------------------------------------

const SOLUBLE = [
  { name: "塩化ナトリウム", formula: "NaCl", molarMass: 58.5 },
  { name: "水酸化ナトリウム", formula: "NaOH", molarMass: 40 },
  { name: "グルコース", formula: "C~6~H~12~O~6~", molarMass: 180 },
  { name: "塩化水素", formula: "HCl", molarMass: 36.5 },
  { name: "硫酸", formula: "H~2~SO~4~", molarMass: 98 },
  { name: "エタノール", formula: "C~2~H~5~OH", molarMass: 46 },
];

function concentrationFromMol() {
  const s = pick(SOLUBLE);
  // (濃度, 体積) の組み合わせから選ぶ。物質量が小数第4位まで続く
  // 組み合わせ（0.25 mol/L × 250 mL = 0.0625 mol）だけ除く。
  const combos = [];
  for (const conc of [0.1, 0.2, 0.25, 0.5, 1.0, 2.0]) {
    for (const volMl of [100, 200, 250, 500]) {
      if (Number.isInteger(conc * volMl)) combos.push({ conc, volMl });
    }
  }
  const { conc, volMl } = pick(combos);
  const mol = conc * (volMl / 1000);
  return {
    kind: "calc", category: "モル濃度",
    prompt: `${s.name}（${s.formula}）${fmt(mol)} mol を水に溶かして ${volMl} mL の水溶液にした。モル濃度は何 mol/L か。`,
    unit: "mol/L", choices: null, answerValue: conc, answerChoice: null,
    correctAnswerText: `${fmt(conc)} mol/L`,
    explanation: `モル濃度（mol/L）＝ 溶質の物質量（mol）÷ 溶液の体積（L）\n体積は ${volMl} mL ＝ ${fmt(volMl / 1000)} L なので、\n${fmt(mol)} ÷ ${fmt(volMl / 1000)} ＝ ${fmt(conc)} mol/L`,
  };
}

function molFromConcentration() {
  const s = pick(SOLUBLE);
  const conc = pick([0.1, 0.2, 0.5, 1.0, 2.0]);
  const volMl = pick([50, 100, 200, 250, 500]);
  const mol = conc * (volMl / 1000);
  return {
    kind: "calc", category: "モル濃度",
    prompt: `${fmt(conc)} mol/L の${s.name}（${s.formula}）水溶液 ${volMl} mL に含まれる${s.name}は何 mol か。`,
    unit: "mol", choices: null, answerValue: mol, answerChoice: null,
    correctAnswerText: `${fmt(mol)} mol`,
    explanation: `溶質の物質量（mol）＝ モル濃度（mol/L）× 体積（L）\n体積は ${volMl} mL ＝ ${fmt(volMl / 1000)} L なので、\n${fmt(conc)} × ${fmt(volMl / 1000)} ＝ ${fmt(mol)} mol`,
  };
}

function concentrationFromMass(opts) {
  const s = pick([
    { name: "水酸化ナトリウム", formula: "NaOH", molarMass: 40 },
    { name: "塩化ナトリウム", formula: "NaCl", molarMass: 58.5 },
    { name: "グルコース", formula: "C~6~H~12~O~6~", molarMass: 180 },
    { name: "水酸化カリウム", formula: "KOH", molarMass: 56 },
  ]);
  // Curated (concentration, volume) pairs so the given mass stays a
  // terminating, tidy decimal for every substance above.
  const { conc, volMl } = pick([
    { conc: 0.1, volMl: 1000 }, { conc: 0.2, volMl: 500 },
    { conc: 0.5, volMl: 200 }, { conc: 1.0, volMl: 100 },
    { conc: 0.2, volMl: 1000 }, { conc: 0.5, volMl: 400 },
    { conc: 1.0, volMl: 200 }, { conc: 0.5, volMl: 1000 },
    { conc: 1.0, volMl: 500 },
  ]);
  const mol = conc * (volMl / 1000);
  const mass = mol * s.molarMass;
  return {
    kind: "calc", category: "モル濃度",
    prompt: `${s.name}（${s.formula}${molarMassLabel(s.molarMass, opts.showMolarMass)}）${fmt(mass)} g を水に溶かして ${volMl} mL にした。モル濃度は何 mol/L か。`,
    unit: "mol/L", choices: null, answerValue: conc, answerChoice: null,
    correctAnswerText: `${fmt(conc)} mol/L`,
    explanation: `${molarMassNote(s.formula, opts.showMolarMass)}まず物質量を求めます。\n${fmt(mass)} g ÷ ${fmt(s.molarMass)} g/mol ＝ ${fmt(mol)} mol\nモル濃度 ＝ ${fmt(mol)} mol ÷ ${fmt(volMl / 1000)} L ＝ ${fmt(conc)} mol/L`,
  };
}

// --- 5. molar mass from atomic weights -------------------------------------

/**
 * Molar-mass questions (物質量 level 1 only). Sometimes the question asks
 * for the 分子量 (molecular substances) or 式量 (ionic / formula-unit
 * substances) instead of the モル質量, using the correct term for the
 * substance. Atomic weights are shown in the reference panel.
 */
const MOLAR_MASS_PROBLEMS = [
  { name: "硫酸", formula: "H~2~SO~4~", breakdown: "1.0×2 ＋ 32 ＋ 16×4", value: 98, kind: "molecular" },
  { name: "グルコース", formula: "C~6~H~12~O~6~", breakdown: "12×6 ＋ 1.0×12 ＋ 16×6", value: 180, kind: "molecular" },
  { name: "アンモニア", formula: "NH~3~", breakdown: "14 ＋ 1.0×3", value: 17, kind: "molecular" },
  { name: "エタノール", formula: "C~2~H~5~OH", breakdown: "12×2 ＋ 1.0×6 ＋ 16", value: 46, kind: "molecular" },
  { name: "硝酸", formula: "HNO~3~", breakdown: "1.0 ＋ 14 ＋ 16×3", value: 63, kind: "molecular" },
  { name: "水", formula: "H~2~O", breakdown: "1.0×2 ＋ 16", value: 18, kind: "molecular" },
  { name: "二酸化炭素", formula: "CO~2~", breakdown: "12 ＋ 16×2", value: 44, kind: "molecular" },
  { name: "メタン", formula: "CH~4~", breakdown: "12 ＋ 1.0×4", value: 16, kind: "molecular" },
  { name: "炭酸カルシウム", formula: "CaCO~3~", breakdown: "40 ＋ 12 ＋ 16×3", value: 100, kind: "formula" },
  { name: "水酸化カルシウム", formula: "Ca(OH)~2~", breakdown: "40 ＋ (16＋1.0)×2", value: 74, kind: "formula" },
  { name: "塩化ナトリウム", formula: "NaCl", breakdown: "23 ＋ 35.5", value: 58.5, kind: "formula" },
  { name: "水酸化ナトリウム", formula: "NaOH", breakdown: "23 ＋ 16 ＋ 1.0", value: 40, kind: "formula" },
  { name: "塩化カルシウム", formula: "CaCl~2~", breakdown: "40 ＋ 35.5×2", value: 111, kind: "formula" },
  { name: "硫酸銅(II)", formula: "CuSO~4~", breakdown: "64 ＋ 32 ＋ 16×4", value: 160, kind: "formula" },
];

function molarMassQuestion() {
  const p = pick(MOLAR_MASS_PROBLEMS);
  // About half the time, ask for 分子量 / 式量 instead of モル質量.
  const askRelative = Math.random() < 0.5;
  const term = askRelative ? (p.kind === "molecular" ? "分子量" : "式量") : "モル質量";
  return {
    kind: "calc", category: term,
    prompt: askRelative
      ? `${p.name}（${p.formula}）の${term}はいくつか。`
      : `${p.name}（${p.formula}）のモル質量は何 g/mol か。`,
    unit: askRelative ? null : "g/mol", choices: null,
    answerValue: p.value, answerChoice: null,
    correctAnswerText: askRelative
      ? `${fmt(p.value)}（モル質量は ${fmt(p.value)} g/mol）`
      : `${fmt(p.value)} g/mol`,
    explanation:
      `化学式に含まれる原子の原子量を合計します。\n${p.breakdown} ＝ ${fmt(p.value)}\n` +
      (askRelative
        ? `よって${term}は ${fmt(p.value)} です。${term}の数値は、モル質量（g/mol）の数値と等しくなります。`
        : `よってモル質量は ${fmt(p.value)} g/mol です。`),
  };
}

// --- 6. stoichiometric ratio -----------------------------------------------



const REACTIONS = [
  { equation: "2H~2~ ＋ O~2~ → 2H~2~O", reactantCount: 2, species: [
    { name: "水素", formula: "H~2~", coeff: 2, molarMass: 2, isGas: true },
    { name: "酸素", formula: "O~2~", coeff: 1, molarMass: 32, isGas: true },
    { name: "水", formula: "H~2~O", coeff: 2, molarMass: 18, isGas: false },
  ]},
  { equation: "CH~4~ ＋ 2O~2~ → CO~2~ ＋ 2H~2~O", reactantCount: 2, species: [
    { name: "メタン", formula: "CH~4~", coeff: 1, molarMass: 16, isGas: true },
    { name: "酸素", formula: "O~2~", coeff: 2, molarMass: 32, isGas: true },
    { name: "二酸化炭素", formula: "CO~2~", coeff: 1, molarMass: 44, isGas: true },
    { name: "水", formula: "H~2~O", coeff: 2, molarMass: 18, isGas: false },
  ]},
  { equation: "CaCO~3~ ＋ 2HCl → CaCl~2~ ＋ CO~2~ ＋ H~2~O", reactantCount: 2, species: [
    { name: "炭酸カルシウム", formula: "CaCO~3~", coeff: 1, molarMass: 100, isGas: false },
    { name: "塩化水素", formula: "HCl", coeff: 2, molarMass: 36.5, isGas: false },
    { name: "二酸化炭素", formula: "CO~2~", coeff: 1, molarMass: 44, isGas: true },
  ]},
  { equation: "Zn ＋ 2HCl → ZnCl~2~ ＋ H~2~", reactantCount: 2, species: [
    { name: "亜鉛", formula: "Zn", coeff: 1, molarMass: 65, isGas: false },
    { name: "塩化水素", formula: "HCl", coeff: 2, molarMass: 36.5, isGas: false },
    { name: "水素", formula: "H~2~", coeff: 1, molarMass: 2, isGas: true },
  ]},
  { equation: "N~2~ ＋ 3H~2~ → 2NH~3~", reactantCount: 2, species: [
    { name: "窒素", formula: "N~2~", coeff: 1, molarMass: 28, isGas: true },
    { name: "水素", formula: "H~2~", coeff: 3, molarMass: 2, isGas: true },
    { name: "アンモニア", formula: "NH~3~", coeff: 2, molarMass: 17, isGas: true },
  ]},
  { equation: "2H~2~O~2~ → 2H~2~O ＋ O~2~", reactantCount: 1, species: [
    { name: "過酸化水素", formula: "H~2~O~2~", coeff: 2, molarMass: 34, isGas: false },
    { name: "水", formula: "H~2~O", coeff: 2, molarMass: 18, isGas: false },
    { name: "酸素", formula: "O~2~", coeff: 1, molarMass: 32, isGas: true },
  ]},
  { equation: "2Na ＋ Cl~2~ → 2NaCl", reactantCount: 2, species: [
    { name: "ナトリウム", formula: "Na", coeff: 2, molarMass: 23, isGas: false },
    { name: "塩素", formula: "Cl~2~", coeff: 1, molarMass: 71, isGas: true },
    { name: "塩化ナトリウム", formula: "NaCl", coeff: 2, molarMass: 58.5, isGas: false },
  ]},
  { equation: "Mg ＋ 2HCl → MgCl~2~ ＋ H~2~", reactantCount: 2, species: [
    { name: "マグネシウム", formula: "Mg", coeff: 1, molarMass: 24, isGas: false },
    { name: "塩化水素", formula: "HCl", coeff: 2, molarMass: 36.5, isGas: false },
    { name: "水素", formula: "H~2~", coeff: 1, molarMass: 2, isGas: true },
  ]},
];

function stoichiometryQuestion(mode, opts) {
  const r = pick(REACTIONS);
  const order = shuffle(r.species.map((_, i) => i));
  const givenIdx = order[0];
  const targetIdx = order[1];
  const given = r.species[givenIdx];
  const target = r.species[targetIdx];
  // Pick the reaction extent first so both amounts are terminating
  // decimals even for coefficient ratios like 1 : 3.
  const extent = pick([0.1, 0.2, 0.25, 0.5, 1.0]);
  const givenMol = given.coeff * extent;
  const targetMol = target.coeff * extent;

  const givenIsReactant = givenIdx < r.reactantCount;
  const targetIsReactant = targetIdx < r.reactantCount;
  const givenPhrase = givenIsReactant
    ? `${given.name}（${given.formula}）${fmt(givenMol)} mol が反応するとき`
    : `${given.name}（${given.formula}）${fmt(givenMol)} mol が生成するとき`;
  const targetPhrase = targetIsReactant
    ? givenIsReactant
      ? `一緒に反応する${target.name}（${target.formula}）`
      : `反応した${target.name}（${target.formula}）`
    : `生成する${target.name}（${target.formula}）`;

  // Decide what to ask for: mol, mass, or (for gases) volume at STP.
  const askOptions = ["mol"];
  if (target.molarMass !== null) askOptions.push("mass");
  if (target.isGas) askOptions.push("volume");
  const ask = mode && askOptions.includes(mode) ? mode : pick(askOptions);

  const ratioLine =
    `係数比より、${given.name}（${given.formula}）と${target.name}（${target.formula}）の物質量の比は ${given.coeff} ： ${target.coeff} です。\n` +
    `${target.name}の物質量 ＝ ${fmt(givenMol)} mol × ${target.coeff}/${given.coeff} ＝ ${fmt(targetMol)} mol`;

  if (ask === "mass" && target.molarMass !== null) {
    const mass = targetMol * target.molarMass;
    return {
      kind: "calc", category: "化学反応式の量的関係",
      prompt: `次の反応で、${givenPhrase}、${targetPhrase}${opts.showMolarMass ? `（モル質量 ${fmt(target.molarMass)} g/mol）` : ""}は何 g か。\n${r.equation}`,
      unit: "g", choices: null, answerValue: mass, answerChoice: null,
      correctAnswerText: `${fmt(mass)} g`,
      explanation: `${molarMassNote(target.formula, opts.showMolarMass)}${ratioLine}\n質量 ＝ ${fmt(targetMol)} mol × ${fmt(target.molarMass)} g/mol ＝ ${fmt(mass)} g`,
    };
  }
  if (ask === "volume") {
    const vol = targetMol * 22.4;
    return {
      kind: "calc", category: "化学反応式の量的関係",
      prompt: `次の反応で、${givenPhrase}、${targetPhrase}は標準状態で何 L か。\n${r.equation}`,
      unit: "L", choices: null, answerValue: vol, answerChoice: null,
      correctAnswerText: `${fmt(vol)} L`,
      explanation: `${ratioLine}\n標準状態では気体 1 mol ＝ 22.4 L なので、\n体積 ＝ ${fmt(targetMol)} mol × 22.4 L/mol ＝ ${fmt(vol)} L`,
    };
  }
  return {
    kind: "calc", category: "化学反応式の量的関係",
    prompt: `次の反応で、${givenPhrase}、${targetPhrase}は何 mol か。\n${r.equation}`,
    unit: "mol", choices: null, answerValue: targetMol, answerChoice: null,
    correctAnswerText: `${fmt(targetMol)} mol`,
    explanation: ratioLine,
  };
}

// --- 7. acid / base calculations (酸と塩基の反応) ---------------------------

function phFromHydrogenIon() {
  const n = pick([1, 2, 3, 4, 5, 6]);
  return {
    kind: "calc", category: "pH",
    prompt: `水素イオン濃度 [H^+^] が 1.0×10^-${n}^ mol/L の水溶液の pH はいくつか。`,
    unit: null, choices: null, answerValue: n, answerChoice: null,
    correctAnswerText: `pH ${n}`,
    explanation: `pH ＝ -log~10~[H^+^] なので、[H^+^] ＝ 1.0×10^-${n}^ mol/L のとき pH ＝ ${n} です。`,
  };
}

function hydrogenIonFromPh() {
  const n = pick([1, 2, 3, 4, 5, 6]);
  return {
    kind: "calc", category: "pH",
    prompt: `pH ${n} の水溶液の水素イオン濃度 [H^+^] は 1.0×10^□^ mol/L と表せる。□に入る数はいくつか。`,
    unit: null, choices: null, answerValue: -n, answerChoice: null,
    correctAnswerText: `-${n}（[H^+^] ＝ 1.0×10^-${n}^ mol/L）`,
    explanation: `pH ${n} のとき [H^+^] ＝ 1.0×10^-${n}^ mol/L です。pH が1小さいと [H^+^] は10倍になります。`,
  };
}

function phFromHydroxideIon() {
  const n = pick([1, 2, 3, 4]);
  const ph = 14 - n;
  return {
    kind: "calc", category: "pH",
    prompt: `25℃で、水酸化物イオン濃度 [OH^-^] が 1.0×10^-${n}^ mol/L の水溶液の pH はいくつか。`,
    unit: null, choices: null, answerValue: ph, answerChoice: null,
    correctAnswerText: `pH ${ph}`,
    explanation: `25℃では [H^+^][OH^-^] ＝ 1.0×10^-14^ なので、[H^+^] ＝ 1.0×10^-14^ ÷ 1.0×10^-${n}^ ＝ 1.0×10^-${ph}^ mol/L。\nよって pH ＝ ${ph} です。`,
  };
}

function phAfterDilution() {
  const startPh = pick([1, 2, 3]);
  const factor = pick([10, 100]);
  const steps = factor === 10 ? 1 : 2;
  const ph = startPh + steps;
  return {
    kind: "calc", category: "pH",
    prompt: `pH ${startPh} の塩酸を水で ${factor} 倍に薄めた。薄めた後の pH はおよそいくつか。（塩酸は強酸で、完全に電離しているとする）`,
    unit: null, choices: null, answerValue: ph, answerChoice: null,
    correctAnswerText: `pH ${ph}`,
    explanation: `${factor} 倍に薄めると [H^+^] は ${factor} 分の1、つまり 10^-${steps}^ 倍になります。\npH は ${steps} 大きくなって ${startPh} ＋ ${steps} ＝ ${ph} です。`,
  };
}

/** Nice-number (concentration, volume) pairs for titration problems. */
function titrationPair() {
  const combos = [];
  for (const acidConc of [0.1, 0.2, 0.25, 0.5]) {
    for (const acidVol of [10, 20, 25, 40, 50]) {
      for (const baseConc of [0.1, 0.2, 0.25, 0.5]) {
        const baseVol = (acidConc * acidVol) / baseConc;
        if (baseVol >= 5 && baseVol <= 50 && Number.isInteger(baseVol * 2)) {
          combos.push({ acidConc, acidVol, baseConc, baseVol });
        }
      }
    }
  }
  return pick(combos);
}

function neutralizationVolume() {
  const { acidConc, acidVol, baseConc, baseVol } = titrationPair();
  return {
    kind: "calc", category: "中和滴定",
    prompt: `${fmt(acidConc)} mol/L の塩酸 ${acidVol} mL をちょうど中和するには、${fmt(baseConc)} mol/L の水酸化ナトリウム水溶液が何 mL 必要か。`,
    unit: "mL", choices: null, answerValue: baseVol, answerChoice: null,
    correctAnswerText: `${fmt(baseVol)} mL`,
    explanation:
      `中和では H^+^ と OH^-^ の物質量が等しくなります。どちらも1価なので、\n` +
      `${fmt(acidConc)} mol/L × ${acidVol} mL ＝ ${fmt(baseConc)} mol/L × V mL\n` +
      `V ＝ ${fmt(acidConc)} × ${acidVol} ÷ ${fmt(baseConc)} ＝ ${fmt(baseVol)} mL`,
  };
}

function unknownConcentration() {
  const { acidConc, acidVol, baseConc, baseVol } = titrationPair();
  return {
    kind: "calc", category: "中和滴定",
    prompt: `濃度不明の塩酸 ${acidVol} mL を、${fmt(baseConc)} mol/L の水酸化ナトリウム水溶液で滴定したところ、${fmt(baseVol)} mL でちょうど中和した。塩酸のモル濃度は何 mol/L か。`,
    unit: "mol/L", choices: null, answerValue: acidConc, answerChoice: null,
    correctAnswerText: `${fmt(acidConc)} mol/L`,
    explanation:
      `中和点では H^+^ と OH^-^ の物質量が等しいので、塩酸の濃度を c mol/L とすると\n` +
      `c × ${acidVol} mL ＝ ${fmt(baseConc)} mol/L × ${fmt(baseVol)} mL\n` +
      `c ＝ ${fmt(baseConc)} × ${fmt(baseVol)} ÷ ${acidVol} ＝ ${fmt(acidConc)} mol/L`,
  };
}

function sulfuricAcidNeutralization() {
  const combos = [];
  for (const acidConc of [0.1, 0.2, 0.25, 0.5]) {
    for (const acidVol of [10, 20, 25]) {
      for (const baseConc of [0.1, 0.2, 0.5]) {
        const baseVol = (2 * acidConc * acidVol) / baseConc;
        if (baseVol >= 5 && baseVol <= 50 && Number.isInteger(baseVol * 2)) {
          combos.push({ acidConc, acidVol, baseConc, baseVol });
        }
      }
    }
  }
  const { acidConc, acidVol, baseConc, baseVol } = pick(combos);
  return {
    kind: "calc", category: "中和滴定",
    prompt: `${fmt(acidConc)} mol/L の硫酸 ${acidVol} mL をちょうど中和するには、${fmt(baseConc)} mol/L の水酸化ナトリウム水溶液が何 mL 必要か。（硫酸は2価の酸）`,
    unit: "mL", choices: null, answerValue: baseVol, answerChoice: null,
    correctAnswerText: `${fmt(baseVol)} mL`,
    explanation:
      `硫酸は2価なので、H^+^ の物質量は硫酸の物質量の2倍です。\n` +
      `2 × ${fmt(acidConc)} mol/L × ${acidVol} mL ＝ ${fmt(baseConc)} mol/L × V mL\n` +
      `V ＝ 2 × ${fmt(acidConc)} × ${acidVol} ÷ ${fmt(baseConc)} ＝ ${fmt(baseVol)} mL`,
  };
}

function hydroxideMassToNeutralize() {
  const conc = pick([0.1, 0.2, 0.5, 1.0]);
  const volMl = pick([50, 100, 200, 250]);
  const mol = conc * (volMl / 1000);
  const mass = mol * 40;
  return {
    kind: "calc", category: "中和の量的関係",
    prompt: `${fmt(conc)} mol/L の塩酸 ${volMl} mL をちょうど中和するには、水酸化ナトリウム（NaOH、モル質量 40 g/mol）が何 g 必要か。`,
    unit: "g", choices: null, answerValue: mass, answerChoice: null,
    correctAnswerText: `${fmt(mass)} g`,
    explanation:
      `塩酸中の H^+^ の物質量 ＝ ${fmt(conc)} mol/L × ${fmt(volMl / 1000)} L ＝ ${fmt(mol)} mol\n` +
      `必要な NaOH も ${fmt(mol)} mol なので、質量 ＝ ${fmt(mol)} mol × 40 g/mol ＝ ${fmt(mass)} g`,
  };
}

function hydrogenIonMoles() {
  const useSulfuric = Math.random() < 0.5;
  const conc = pick([0.1, 0.2, 0.5]);
  const volMl = pick([50, 100, 200, 250]);
  const acidMol = conc * (volMl / 1000);
  const hMol = useSulfuric ? acidMol * 2 : acidMol;
  const name = useSulfuric ? "硫酸（2価の酸）" : "塩酸（1価の酸）";
  return {
    kind: "calc", category: "中和の量的関係",
    prompt: `${fmt(conc)} mol/L の${name} ${volMl} mL に含まれる H^+^ は何 mol か。（完全に電離しているとする）`,
    unit: "mol", choices: null, answerValue: hMol, answerChoice: null,
    correctAnswerText: `${fmt(hMol)} mol`,
    explanation: useSulfuric
      ? `硫酸の物質量 ＝ ${fmt(conc)} mol/L × ${fmt(volMl / 1000)} L ＝ ${fmt(acidMol)} mol\n硫酸は2価なので、H^+^ の物質量はその2倍で ${fmt(hMol)} mol です。`
      : `塩酸は1価の酸なので、H^+^ の物質量 ＝ 塩酸の物質量 ＝ ${fmt(conc)} mol/L × ${fmt(volMl / 1000)} L ＝ ${fmt(hMol)} mol です。`,
  };
}

function excessNeutralization() {
  // HCl in excess over NaOH (or the reverse), ask for the leftover ion.
  const conc = pick([0.1, 0.2, 0.5]);
  const bigVol = pick([100, 200]);
  const smallVol = pick([40, 50, 80]);
  const acidExcess = Math.random() < 0.5;
  const acidVol = acidExcess ? bigVol : smallVol;
  const baseVol = acidExcess ? smallVol : bigVol;
  const acidMol = conc * (acidVol / 1000);
  const baseMol = conc * (baseVol / 1000);
  const leftover = Math.abs(acidMol - baseMol);
  const ion = acidExcess ? "H^+^" : "OH^-^";
  return {
    kind: "calc", category: "中和の量的関係",
    prompt: `${fmt(conc)} mol/L の塩酸 ${acidVol} mL と ${fmt(conc)} mol/L の水酸化ナトリウム水溶液 ${baseVol} mL を混ぜた。反応後に残る ${ion} は何 mol か。`,
    unit: "mol", choices: null, answerValue: leftover, answerChoice: null,
    correctAnswerText: `${fmt(leftover)} mol`,
    explanation:
      `H^+^ の物質量 ＝ ${fmt(conc)} × ${fmt(acidVol / 1000)} ＝ ${fmt(acidMol)} mol\n` +
      `OH^-^ の物質量 ＝ ${fmt(conc)} × ${fmt(baseVol / 1000)} ＝ ${fmt(baseMol)} mol\n` +
      `少ない方に合わせて中和が進むので、${ion} が ${fmt(Math.max(acidMol, baseMol))} − ${fmt(Math.min(acidMol, baseMol))} ＝ ${fmt(leftover)} mol 残ります。`,
  };
}

// ===========================================================================
// Level 2 / Level 3 generators.
// Level 1 = the original one-step conversions above.
// Level 2 = two-step calculations. Level 3 = multi-step / applied problems.
// ===========================================================================

// --- 2段階の計算（物質量レベル3・溶液の濃度/量的関係レベル2） ----------------

function massToParticles(opts) {
  const s = pick(SUBSTANCES);
  const mol = pick([0.1, 0.2, 0.25, 0.5, 1.0, 1.5, 2.0]);
  const mass = mol * s.molarMass;
  const coeff = mol * AVOGADRO;
  return {
    kind: "calc", category: "物質量（2段階）",
    prompt: `${s.name}（${s.formula}${molarMassLabel(s.molarMass, opts.showMolarMass)}）${fmt(mass)} g に含まれる粒子の数は何個か。（答えは a×10^n^ 個の形で、a が1以上10未満になるように入力）`,
    unit: "個", choices: null, answerValue: coeff * 10 ** 23, answerChoice: null,
    correctAnswerText: `${fmtParticleCount(coeff)} 個`,
    explanation:
      `${molarMassNote(s.formula, opts.showMolarMass)}① まず物質量を求めます。\n${fmt(mass)} g ÷ ${fmt(s.molarMass)} g/mol ＝ ${fmt(mol)} mol\n` +
      `② 粒子数 ＝ 物質量 × アボガドロ定数\n＝ ${fmt(mol)} × ${fmtAvogadro()}×10^23^ ＝ ${fmtParticleCount(coeff)} 個`,
  };
}

function gasVolumeToMass(opts) {
  const s = pick(GASES);
  const mol = pick([0.25, 0.5, 0.75, 1.0, 1.5, 2.0]);
  const vol = mol * 22.4;
  const mass = mol * s.molarMass;
  return {
    kind: "calc", category: "気体の体積（2段階）",
    prompt: `標準状態で ${s.name}（${s.formula}${molarMassLabel(s.molarMass, opts.showMolarMass)}）が ${fmt(vol)} L ある。質量は何 g か。`,
    unit: "g", choices: null, answerValue: mass, answerChoice: null,
    correctAnswerText: `${fmt(mass)} g`,
    explanation:
      `${molarMassNote(s.formula, opts.showMolarMass)}① 物質量 ＝ ${fmt(vol)} L ÷ 22.4 L/mol ＝ ${fmt(mol)} mol\n` +
      `② 質量 ＝ ${fmt(mol)} mol × ${fmt(s.molarMass)} g/mol ＝ ${fmt(mass)} g`,
  };
}

function massToGasVolume(opts) {
  const s = pick(GASES);
  const mol = pick([0.25, 0.5, 0.75, 1.0, 1.5, 2.0]);
  const mass = mol * s.molarMass;
  const vol = mol * 22.4;
  return {
    kind: "calc", category: "気体の体積（2段階）",
    prompt: `${s.name}（${s.formula}${molarMassLabel(s.molarMass, opts.showMolarMass)}）${fmt(mass)} g は、標準状態で何 L か。`,
    unit: "L", choices: null, answerValue: vol, answerChoice: null,
    correctAnswerText: `${fmt(vol)} L`,
    explanation:
      `${molarMassNote(s.formula, opts.showMolarMass)}① 物質量 ＝ ${fmt(mass)} g ÷ ${fmt(s.molarMass)} g/mol ＝ ${fmt(mol)} mol\n` +
      `② 標準状態の体積 ＝ ${fmt(mol)} mol × 22.4 L/mol ＝ ${fmt(vol)} L`,
  };
}

function dilutionConcentration() {
  const s = pick(SOLUBLE);
  const conc1 = pick([0.5, 1.0, 2.0]);
  const vol1 = pick([25, 50, 100]);
  const factor = pick([2, 4, 5, 10]);
  const vol2 = vol1 * factor;
  const conc2 = conc1 / factor;
  return {
    kind: "calc", category: "溶液の希釈",
    prompt: `${fmt(conc1)} mol/L の${s.name}（${s.formula}）水溶液 ${vol1} mL に水を加えて ${vol2} mL にした。薄めた後のモル濃度は何 mol/L か。`,
    unit: "mol/L", choices: null, answerValue: conc2, answerChoice: null,
    correctAnswerText: `${fmt(conc2)} mol/L`,
    explanation:
      `希釈しても溶質の物質量は変わりません。\n` +
      `溶質の物質量 ＝ ${fmt(conc1)} mol/L × ${fmt(vol1 / 1000)} L ＝ ${fmt(conc1 * vol1 / 1000)} mol\n` +
      `薄めた後の濃度 ＝ ${fmt(conc1 * vol1 / 1000)} mol ÷ ${fmt(vol2 / 1000)} L ＝ ${fmt(conc2)} mol/L\n` +
      `（体積が ${factor} 倍になったので、濃度は ${factor} 分の1になります）`,
  };
}

function massPercentConcentration(_opts, forwardOnly = false) {
  const s = pick([
    { name: "塩化ナトリウム", formula: "NaCl" },
    { name: "グルコース", formula: "C~6~H~12~O~6~" },
    { name: "水酸化ナトリウム", formula: "NaOH" },
  ]);
  const solute = pick([5, 10, 15, 20, 25, 30]);
  const total = pick([100, 200, 250, 500]);
  const water = total - solute;
  const percent = (solute / total) * 100;
  if (forwardOnly || Math.random() < 0.5) {
    return {
      kind: "calc", category: "質量パーセント濃度",
      prompt: `${s.name}（${s.formula}）${solute} g を水 ${water} g に溶かした。質量パーセント濃度は何 % か。`,
      unit: "%", choices: null, answerValue: percent, answerChoice: null,
      correctAnswerText: `${fmt(percent)} %`,
      explanation:
        `溶液の質量 ＝ 溶質 ${solute} g ＋ 水 ${water} g ＝ ${total} g\n` +
        `質量パーセント濃度 ＝ ${solute} ÷ ${total} × 100 ＝ ${fmt(percent)} %\n` +
        `（分母は水の質量ではなく、溶液全体の質量です）`,
    };
  }
  return {
    kind: "calc", category: "質量パーセント濃度",
    prompt: `質量パーセント濃度 ${fmt(percent)} % の${s.name}（${s.formula}）水溶液 ${total} g に含まれる${s.name}は何 g か。`,
    unit: "g", choices: null, answerValue: solute, answerChoice: null,
    correctAnswerText: `${solute} g`,
    explanation:
      `溶質の質量 ＝ 溶液の質量 × 質量パーセント濃度 ÷ 100\n` +
      `＝ ${total} g × ${fmt(percent)} ÷ 100 ＝ ${solute} g`,
  };
}

function stoichMassToMass(opts) {
  const r = pick(REACTIONS);
  const reactants = r.species.slice(0, r.reactantCount).filter((sp) => sp.molarMass !== null);
  const products = r.species.slice(r.reactantCount).filter((sp) => sp.molarMass !== null);
  const given = pick(reactants);
  const target = pick(products);
  const extent = pick([0.1, 0.2, 0.25, 0.5]);
  const givenMol = given.coeff * extent;
  const givenMass = givenMol * (given.molarMass);
  const targetMol = target.coeff * extent;
  const targetMass = targetMol * (target.molarMass);
  return {
    kind: "calc", category: "化学反応式の量的関係",
    prompt: `次の反応で、${given.name}（${given.formula}${molarMassLabel(given.molarMass, opts.showMolarMass)}）${fmt(givenMass)} g がすべて反応すると、${target.name}（${target.formula}${molarMassLabel(target.molarMass, opts.showMolarMass)}）は何 g 生成するか。\n${r.equation}`,
    unit: "g", choices: null, answerValue: targetMass, answerChoice: null,
    correctAnswerText: `${fmt(targetMass)} g`,
    explanation:
      `${molarMassNote(given.formula, opts.showMolarMass)}${molarMassNote(target.formula, opts.showMolarMass)}① ${given.name}の物質量 ＝ ${fmt(givenMass)} g ÷ ${fmt(given.molarMass)} g/mol ＝ ${fmt(givenMol)} mol\n` +
      `② 係数比より、${given.name}と${target.name}の物質量の比は ${given.coeff} ： ${target.coeff} なので、\n` +
      `${target.name}の物質量 ＝ ${fmt(givenMol)} × ${target.coeff}/${given.coeff} ＝ ${fmt(targetMol)} mol\n` +
      `③ ${target.name}の質量 ＝ ${fmt(targetMol)} mol × ${fmt(target.molarMass)} g/mol ＝ ${fmt(targetMass)} g`,
  };
}

function soluteMassForSolution(opts) {
  const s = pick([
    { name: "水酸化ナトリウム", formula: "NaOH", molarMass: 40 },
    { name: "塩化ナトリウム", formula: "NaCl", molarMass: 58.5 },
    { name: "グルコース", formula: "C~6~H~12~O~6~", molarMass: 180 },
    { name: "水酸化カリウム", formula: "KOH", molarMass: 56 },
  ]);
  const { conc, volMl } = pick([
    { conc: 0.1, volMl: 1000 }, { conc: 0.2, volMl: 500 },
    { conc: 0.5, volMl: 200 }, { conc: 1.0, volMl: 100 },
    { conc: 0.2, volMl: 1000 }, { conc: 0.5, volMl: 400 },
    { conc: 1.0, volMl: 200 }, { conc: 0.5, volMl: 1000 },
    { conc: 1.0, volMl: 500 },
  ]);
  const mol = conc * (volMl / 1000);
  const mass = mol * s.molarMass;
  return {
    kind: "calc", category: "モル濃度（2段階）",
    prompt: `${fmt(conc)} mol/L の${s.name}（${s.formula}${molarMassLabel(s.molarMass, opts.showMolarMass)}）水溶液を ${volMl} mL つくるには、${s.name}が何 g 必要か。`,
    unit: "g", choices: null, answerValue: mass, answerChoice: null,
    correctAnswerText: `${fmt(mass)} g`,
    explanation:
      `${molarMassNote(s.formula, opts.showMolarMass)}① 必要な物質量 ＝ ${fmt(conc)} mol/L × ${fmt(volMl / 1000)} L ＝ ${fmt(mol)} mol\n` +
      `② 質量 ＝ ${fmt(mol)} mol × ${fmt(s.molarMass)} g/mol ＝ ${fmt(mass)} g`,
  };
}

// --- 応用問題（溶液の濃度/量的関係レベル3） -----------------------------------


function limitingReagentMol() {
  const cases = [
    { equation: "2H~2~ ＋ O~2~ → 2H~2~O", names: ["H~2~", "O~2~", "H~2~O"], coeffs: [2, 1, 2], initial: [3.0, 1.0] },
    { equation: "2H~2~ ＋ O~2~ → 2H~2~O", names: ["H~2~", "O~2~", "H~2~O"], coeffs: [2, 1, 2], initial: [1.0, 1.0] },
    { equation: "N~2~ ＋ 3H~2~ → 2NH~3~", names: ["N~2~", "H~2~", "NH~3~"], coeffs: [1, 3, 2], initial: [1.0, 1.5] },
    { equation: "N~2~ ＋ 3H~2~ → 2NH~3~", names: ["N~2~", "H~2~", "NH~3~"], coeffs: [1, 3, 2], initial: [0.5, 3.0] },
    { equation: "CH~4~ ＋ 2O~2~ → CO~2~ ＋ 2H~2~O", names: ["CH~4~", "O~2~", "CO~2~"], coeffs: [1, 2, 1], initial: [1.0, 1.0] },
    { equation: "2Na ＋ Cl~2~ → 2NaCl", names: ["Na", "Cl~2~", "NaCl"], coeffs: [2, 1, 2], initial: [1.0, 1.0] },
  ];
  const c = pick(cases);
  const scale = pick([0.5, 1, 2]);
  const [a0, b0] = [c.initial[0] * scale, c.initial[1] * scale];
  const [ca, cb, cp] = c.coeffs;
  // Reaction extent is limited by the reactant that runs out first.
  const extent = Math.min(a0 / ca, b0 / cb);
  const usedA = ca * extent;
  const usedB = cb * extent;
  const made = cp * extent;
  const leftA = a0 - usedA;
  const leftB = b0 - usedB;
  const limitingName = leftA <= 1e-9 ? c.names[0] : c.names[1];
  const excessIdx = leftA <= 1e-9 ? 1 : 0;
  const excessName = c.names[excessIdx];
  const excessLeft = excessIdx === 0 ? leftA : leftB;
  const askProduct = Math.random() < 0.5;
  const table =
    `物質量（mol）の変化を表にすると、\n` +
    `　　　　　${c.names[0]}｜${c.names[1]}｜${c.names[2]}\n` +
    `反応前　　${fmt(a0)}｜${fmt(b0)}｜0\n` +
    `変化量　　-${fmt(usedA)}｜-${fmt(usedB)}｜+${fmt(made)}\n` +
    `反応後　　${fmt(leftA)}｜${fmt(leftB)}｜${fmt(made)}`;
  return {
    kind: "calc", category: "過不足のある反応",
    prompt:
      `次の反応で、${c.names[0]} ${fmt(a0)} mol と ${c.names[1]} ${fmt(b0)} mol を混ぜて反応させた。` +
      (askProduct
        ? `生成する ${c.names[2]} は何 mol か。`
        : `反応せずに余る ${excessName} は何 mol か。`) +
      `\n${c.equation}`,
    unit: "mol", choices: null,
    answerValue: askProduct ? made : excessLeft, answerChoice: null,
    correctAnswerText: `${fmt(askProduct ? made : excessLeft)} mol`,
    explanation:
      `係数比は ${c.names[0]} ： ${c.names[1]} ＝ ${ca} ： ${cb} です。\n` +
      `${c.names[0]} ${fmt(a0)} mol がすべて反応するには ${c.names[1]} が ${fmt((a0 * cb) / ca)} mol 必要で、` +
      `${c.names[1]} ${fmt(b0)} mol がすべて反応するには ${c.names[0]} が ${fmt((b0 * ca) / cb)} mol 必要です。\n` +
      `実際に不足するのは ${limitingName} で、反応は ${limitingName} がなくなるまで進みます。\n` +
      `${table}\n` +
      (askProduct
        ? `よって生成する ${c.names[2]} は ${fmt(made)} mol です。`
        : `よって余る ${excessName} は ${fmt(excessLeft)} mol です。`),
  };
}

function limitingReagentMass(opts) {
  // Zn + 2HCl -> ZnCl2 + H2, with one reactant in excess; ask H2 volume.
  const znMol = pick([0.1, 0.2, 0.5]);
  const hclMol = pick([0.1, 0.2, 0.3, 0.6, 1.2]);
  const znMass = znMol * 65;
  const extent = Math.min(znMol, hclMol / 2);
  const h2Vol = extent * 22.4;
  const znLimiting = znMol <= hclMol / 2;
  const usedZn = extent;
  const usedHcl = 2 * extent;
  return {
    kind: "calc", category: "過不足のある反応",
    prompt: `亜鉛（Zn${molarMassLabel(65, opts.showMolarMass)}）${fmt(znMass)} g に、塩化水素（HCl）${fmt(hclMol)} mol を含む塩酸を加えた。発生する水素（H~2~）は標準状態で何 L か。\nZn ＋ 2HCl → ZnCl~2~ ＋ H~2~`,
    unit: "L", choices: null, answerValue: h2Vol, answerChoice: null,
    correctAnswerText: `${fmt(h2Vol)} L`,
    explanation:
      `${molarMassNote("Zn", opts.showMolarMass)}① 亜鉛の物質量 ＝ ${fmt(znMass)} g ÷ 65 g/mol ＝ ${fmt(znMol)} mol\n` +
      `② 係数比 Zn ： HCl ＝ 1 ： 2 なので、亜鉛 ${fmt(znMol)} mol には HCl が ${fmt(2 * znMol)} mol 必要です。` +
      `実際の HCl は ${fmt(hclMol)} mol なので、${znLimiting ? "亜鉛が不足し、亜鉛がすべて反応します" : "HCl が不足し、HCl がすべて反応します"}。\n` +
      `物質量（mol）の変化：\n` +
      `　　　　　Zn｜HCl｜H~2~\n` +
      `反応前　　${fmt(znMol)}｜${fmt(hclMol)}｜0\n` +
      `変化量　　-${fmt(usedZn)}｜-${fmt(usedHcl)}｜+${fmt(extent)}\n` +
      `反応後　　${fmt(znMol - usedZn)}｜${fmt(hclMol - usedHcl)}｜${fmt(extent)}\n` +
      `③ 水素の体積 ＝ ${fmt(extent)} mol × 22.4 L/mol ＝ ${fmt(h2Vol)} L`,
  };
}

function densityConversion(opts) {
  const combos = [
    { name: "水酸化ナトリウム", formula: "NaOH", molarMass: 40, percent: 10, density: 1.1, conc: 2.75 },
    { name: "水酸化ナトリウム", formula: "NaOH", molarMass: 40, percent: 20, density: 1.2, conc: 6.0 },
    { name: "グルコース", formula: "C~6~H~12~O~6~", molarMass: 180, percent: 18, density: 1.07, conc: 1.07 },
    { name: "硫酸", formula: "H~2~SO~4~", molarMass: 98, percent: 49, density: 1.4, conc: 7.0 },
  ];
  const c = pick(combos);
  const solutionMass = c.density * 1000;
  const soluteMass = (solutionMass * c.percent) / 100;
  if (Math.random() < 0.5) {
    return {
      kind: "calc", category: "濃度の換算（密度）",
      prompt: `質量パーセント濃度 ${c.percent} %、密度 ${fmt(c.density)} g/mL の${c.name}（${c.formula}${molarMassLabel(c.molarMass, opts.showMolarMass)}）水溶液のモル濃度は何 mol/L か。`,
      unit: "mol/L", choices: null, answerValue: c.conc, answerChoice: null,
      correctAnswerText: `${fmt(c.conc)} mol/L`,
      explanation:
        `${molarMassNote(c.formula, opts.showMolarMass)}溶液 1 L（1000 mL）で考えます。\n` +
        `① 溶液の質量 ＝ 1000 mL × ${fmt(c.density)} g/mL ＝ ${fmt(solutionMass)} g\n` +
        `② 溶質の質量 ＝ ${fmt(solutionMass)} g × ${c.percent} ÷ 100 ＝ ${fmt(soluteMass)} g\n` +
        `③ 溶質の物質量 ＝ ${fmt(soluteMass)} g ÷ ${c.molarMass} g/mol ＝ ${fmt(c.conc)} mol\n` +
        `1 L あたり ${fmt(c.conc)} mol なので、モル濃度は ${fmt(c.conc)} mol/L です。`,
    };
  }
  return {
    kind: "calc", category: "濃度の換算（密度）",
    prompt: `${fmt(c.conc)} mol/L、密度 ${fmt(c.density)} g/mL の${c.name}（${c.formula}${molarMassLabel(c.molarMass, opts.showMolarMass)}）水溶液の質量パーセント濃度は何 % か。`,
    unit: "%", choices: null, answerValue: c.percent, answerChoice: null,
    correctAnswerText: `${c.percent} %`,
    explanation:
      `${molarMassNote(c.formula, opts.showMolarMass)}溶液 1 L（1000 mL）で考えます。\n` +
      `① 溶質の質量 ＝ ${fmt(c.conc)} mol × ${c.molarMass} g/mol ＝ ${fmt(soluteMass)} g\n` +
      `② 溶液の質量 ＝ 1000 mL × ${fmt(c.density)} g/mL ＝ ${fmt(solutionMass)} g\n` +
      `③ 質量パーセント濃度 ＝ ${fmt(soluteMass)} ÷ ${fmt(solutionMass)} × 100 ＝ ${c.percent} %`,
  };
}

function purityOrYield(opts) {
  if (Math.random() < 0.5) {
    // Purity: impure CaCO3 -> CO2 volume.
    // Curated pairs so the sample mass is a tidy terminating decimal.
    const { pureMol, purity } = pick([
      { pureMol: 0.1, purity: 80 }, { pureMol: 0.2, purity: 80 },
      { pureMol: 0.25, purity: 80 }, { pureMol: 0.5, purity: 80 },
      { pureMol: 0.15, purity: 75 }, { pureMol: 0.3, purity: 75 },
      { pureMol: 0.09, purity: 90 }, { pureMol: 0.18, purity: 90 },
      { pureMol: 0.45, purity: 90 },
    ]);
    const pureMass = pureMol * 100;
    const sampleMass = (pureMass * 100) / purity;
    const vol = pureMol * 22.4;
    return {
      kind: "calc", category: "純度を含む量的関係",
      prompt: `純度 ${purity} % の炭酸カルシウム（CaCO~3~${molarMassLabel(100, opts.showMolarMass)}）を含む試料 ${fmt(sampleMass)} g に十分な量の塩酸を加えた。発生する二酸化炭素は標準状態で何 L か。（不純物は塩酸と反応しない）\nCaCO~3~ ＋ 2HCl → CaCl~2~ ＋ CO~2~ ＋ H~2~O`,
      unit: "L", choices: null, answerValue: vol, answerChoice: null,
      correctAnswerText: `${fmt(vol)} L`,
      explanation:
        `${molarMassNote("CaCO~3~", opts.showMolarMass)}① 純粋な CaCO~3~ の質量 ＝ ${fmt(sampleMass)} g × ${purity} ÷ 100 ＝ ${fmt(pureMass)} g\n` +
        `② CaCO~3~ の物質量 ＝ ${fmt(pureMass)} g ÷ 100 g/mol ＝ ${fmt(pureMol)} mol\n` +
        `③ 係数比より CO~2~ も ${fmt(pureMol)} mol 発生するので、\n` +
        `体積 ＝ ${fmt(pureMol)} mol × 22.4 L/mol ＝ ${fmt(vol)} L`,
    };
  }
  // Yield: theoretical vs actual.
  const mol = pick([0.25, 0.5, 1.0]);
  const yieldPercent = pick([75, 80, 90]);
  const reactantMass = mol * 100;
  const theoretical = mol * 44;
  const actual = (theoretical * yieldPercent) / 100;
  return {
    kind: "calc", category: "収率を含む量的関係",
    prompt: `炭酸カルシウム（CaCO~3~${molarMassLabel(100, opts.showMolarMass)}）${fmt(reactantMass)} g に塩酸を加えて二酸化炭素（CO~2~${molarMassLabel(44, opts.showMolarMass)}）を発生させたところ、実際に得られた CO~2~ は ${fmt(actual)} g であった。収率（理論上得られる量に対する割合）は何 % か。\nCaCO~3~ ＋ 2HCl → CaCl~2~ ＋ CO~2~ ＋ H~2~O`,
    unit: "%", choices: null, answerValue: yieldPercent, answerChoice: null,
    correctAnswerText: `${yieldPercent} %`,
    explanation:
      `${molarMassNote("CaCO~3~", opts.showMolarMass)}${molarMassNote("CO~2~", opts.showMolarMass)}① CaCO~3~ の物質量 ＝ ${fmt(reactantMass)} g ÷ 100 g/mol ＝ ${fmt(mol)} mol\n` +
      `② 理論上得られる CO~2~ は ${fmt(mol)} mol で、質量は ${fmt(mol)} × 44 ＝ ${fmt(theoretical)} g\n` +
      `③ 収率 ＝ ${fmt(actual)} ÷ ${fmt(theoretical)} × 100 ＝ ${yieldPercent} %`,
  };
}

function mixingConcentrations() {
  const s = pick(SOLUBLE);
  const combos = [
    { c1: 0.1, v1: 100, c2: 0.3, v2: 100 },
    { c1: 0.2, v1: 50, c2: 0.5, v2: 50 },
    { c1: 0.1, v1: 200, c2: 0.4, v2: 100 },
    { c1: 0.5, v1: 100, c2: 0.1, v2: 400 },
    { c1: 1.0, v1: 50, c2: 0.2, v2: 200 },
  ];
  const { c1, v1, c2, v2 } = pick(combos);
  const mol1 = c1 * (v1 / 1000);
  const mol2 = c2 * (v2 / 1000);
  const conc = (mol1 + mol2) / ((v1 + v2) / 1000);
  return {
    kind: "calc", category: "溶液の混合",
    prompt: `${fmt(c1)} mol/L の${s.name}（${s.formula}）水溶液 ${v1} mL と、${fmt(c2)} mol/L の${s.name}水溶液 ${v2} mL を混ぜた。混合後のモル濃度は何 mol/L か。（体積はそのまま足し合わせるものとする）`,
    unit: "mol/L", choices: null, answerValue: conc, answerChoice: null,
    correctAnswerText: `${fmt(conc)} mol/L`,
    explanation:
      `① 溶質の物質量の合計を求めます。\n` +
      `${fmt(c1)} × ${fmt(v1 / 1000)} ＋ ${fmt(c2)} × ${fmt(v2 / 1000)} ＝ ${fmt(mol1)} ＋ ${fmt(mol2)} ＝ ${fmt(mol1 + mol2)} mol\n` +
      `② 混合後の体積 ＝ ${v1} ＋ ${v2} ＝ ${v1 + v2} mL ＝ ${fmt((v1 + v2) / 1000)} L\n` +
      `③ モル濃度 ＝ ${fmt(mol1 + mol2)} mol ÷ ${fmt((v1 + v2) / 1000)} L ＝ ${fmt(conc)} mol/L`,
  };
}

// --- 酸と塩基の反応 レベル2 ---------------------------------------------------

function phFromStrongAcidConc() {
  const n = pick([1, 2, 3, 4]);
  const concText = ["0.10", "0.010", "0.0010", "0.00010"][n - 1];
  return {
    kind: "calc", category: "pH（2段階）",
    prompt: `${concText} mol/L の塩酸（強酸、完全に電離する）の pH はいくつか。`,
    unit: null, choices: null, answerValue: n, answerChoice: null,
    correctAnswerText: `pH ${n}`,
    explanation:
      `塩酸は1価の強酸なので、[H^+^] ＝ ${concText} mol/L ＝ 1.0×10^-${n}^ mol/L です。\n` +
      `pH ＝ -log~10~[H^+^] ＝ ${n}`,
  };
}

function phFromStrongBaseConc() {
  const n = pick([1, 2, 3]);
  const concText = ["0.10", "0.010", "0.0010"][n - 1];
  const ph = 14 - n;
  return {
    kind: "calc", category: "pH（2段階）",
    prompt: `25℃で、${concText} mol/L の水酸化ナトリウム水溶液（強塩基、完全に電離する）の pH はいくつか。`,
    unit: null, choices: null, answerValue: ph, answerChoice: null,
    correctAnswerText: `pH ${ph}`,
    explanation:
      `NaOH は1価の強塩基なので、[OH^-^] ＝ ${concText} mol/L ＝ 1.0×10^-${n}^ mol/L です。\n` +
      `25℃では [H^+^][OH^-^] ＝ 1.0×10^-14^ なので、[H^+^] ＝ 1.0×10^-14^ ÷ 1.0×10^-${n}^ ＝ 1.0×10^-${ph}^ mol/L。\n` +
      `よって pH ＝ ${ph} です。`,
  };
}

function phFromSulfuricConc() {
  const n = pick([2, 3, 4]);
  const concText = { 2: "0.0050", 3: "0.00050", 4: "0.000050" }[n];
  return {
    kind: "calc", category: "pH（2段階）",
    prompt: `${concText} mol/L の硫酸（2価の強酸、完全に電離する）の pH はいくつか。`,
    unit: null, choices: null, answerValue: n, answerChoice: null,
    correctAnswerText: `pH ${n}`,
    explanation:
      `硫酸は2価なので、1分子から H^+^ が2個生じます。\n` +
      `[H^+^] ＝ ${concText} × 2 ＝ 1.0×10^-${n}^ mol/L\n` +
      `pH ＝ -log~10~[H^+^] ＝ ${n}`,
  };
}

function calciumHydroxideNeutralization() {
  const combos = [];
  for (const acidConc of [0.1, 0.2, 0.5]) {
    for (const acidVol of [20, 25, 40, 50]) {
      for (const baseConc of [0.05, 0.1, 0.2]) {
        const baseVol = (acidConc * acidVol) / (2 * baseConc);
        if (baseVol >= 5 && baseVol <= 50 && Number.isInteger(baseVol * 2)) {
          combos.push({ acidConc, acidVol, baseConc, baseVol });
        }
      }
    }
  }
  const { acidConc, acidVol, baseConc, baseVol } = pick(combos);
  return {
    kind: "calc", category: "中和滴定（価数を考慮）",
    prompt: `${fmt(acidConc)} mol/L の塩酸 ${acidVol} mL をちょうど中和するには、${fmt(baseConc)} mol/L の水酸化カルシウム水溶液が何 mL 必要か。（水酸化カルシウム Ca(OH)~2~ は2価の塩基）`,
    unit: "mL", choices: null, answerValue: baseVol, answerChoice: null,
    correctAnswerText: `${fmt(baseVol)} mL`,
    explanation:
      `中和では H^+^ と OH^-^ の物質量が等しくなります。\n` +
      `Ca(OH)~2~ は2価なので、OH^-^ の物質量は Ca(OH)~2~ の物質量の2倍です。\n` +
      `${fmt(acidConc)} mol/L × ${acidVol} mL ＝ 2 × ${fmt(baseConc)} mol/L × V mL\n` +
      `V ＝ ${fmt(acidConc)} × ${acidVol} ÷ (2 × ${fmt(baseConc)}) ＝ ${fmt(baseVol)} mL`,
  };
}

function unknownSulfuricConcentration() {
  const combos = [];
  for (const acidConc of [0.05, 0.1, 0.2, 0.25]) {
    for (const acidVol of [10, 20, 25]) {
      for (const baseConc of [0.1, 0.2, 0.5]) {
        const baseVol = (2 * acidConc * acidVol) / baseConc;
        if (baseVol >= 5 && baseVol <= 50 && Number.isInteger(baseVol * 2)) {
          combos.push({ acidConc, acidVol, baseConc, baseVol });
        }
      }
    }
  }
  const { acidConc, acidVol, baseConc, baseVol } = pick(combos);
  return {
    kind: "calc", category: "中和滴定（価数を考慮）",
    prompt: `濃度不明の硫酸 ${acidVol} mL を、${fmt(baseConc)} mol/L の水酸化ナトリウム水溶液で滴定したところ、${fmt(baseVol)} mL でちょうど中和した。硫酸のモル濃度は何 mol/L か。（硫酸は2価の酸）`,
    unit: "mol/L", choices: null, answerValue: acidConc, answerChoice: null,
    correctAnswerText: `${fmt(acidConc)} mol/L`,
    explanation:
      `硫酸の濃度を c mol/L とすると、硫酸は2価なので H^+^ の物質量は 2 × c × ${acidVol} mL 分です。\n` +
      `中和点では H^+^ と OH^-^ の物質量が等しいので、\n` +
      `2 × c × ${acidVol} ＝ ${fmt(baseConc)} × ${fmt(baseVol)}\n` +
      `c ＝ ${fmt(baseConc)} × ${fmt(baseVol)} ÷ (2 × ${acidVol}) ＝ ${fmt(acidConc)} mol/L`,
  };
}

function naohMassForSulfuric(opts) {
  const conc = pick([0.1, 0.2, 0.5]);
  const volMl = pick([50, 100, 200, 250]);
  const acidMol = conc * (volMl / 1000);
  const naohMol = acidMol * 2;
  const mass = naohMol * 40;
  return {
    kind: "calc", category: "中和の量的関係（価数を考慮）", needsAtomicWeights: true,
    prompt: `${fmt(conc)} mol/L の硫酸 ${volMl} mL をちょうど中和するには、水酸化ナトリウム（NaOH${molarMassLabel(40, opts.showMolarMass)}）が何 g 必要か。（硫酸は2価の酸）`,
    unit: "g", choices: null, answerValue: mass, answerChoice: null,
    correctAnswerText: `${fmt(mass)} g`,
    explanation:
      `${molarMassNote("NaOH", opts.showMolarMass)}① 硫酸の物質量 ＝ ${fmt(conc)} mol/L × ${fmt(volMl / 1000)} L ＝ ${fmt(acidMol)} mol\n` +
      `② 硫酸は2価なので、H^+^ の物質量は ${fmt(acidMol)} × 2 ＝ ${fmt(naohMol)} mol。必要な NaOH も ${fmt(naohMol)} mol です。\n` +
      `③ 質量 ＝ ${fmt(naohMol)} mol × 40 g/mol ＝ ${fmt(mass)} g`,
  };
}

function dilutionPhFromConc() {
  const startPh = pick([1, 2]);
  const concText = startPh === 1 ? "0.10" : "0.010";
  const factor = pick([10, 100, 1000]);
  const steps = Math.round(Math.log10(factor));
  const ph = startPh + steps;
  return {
    kind: "calc", category: "pH（2段階）",
    prompt: `${concText} mol/L の塩酸を水で ${factor} 倍に薄めた。薄めた後の pH はおよそいくつか。（塩酸は強酸で、完全に電離しているとする）`,
    unit: null, choices: null, answerValue: ph, answerChoice: null,
    correctAnswerText: `pH ${ph}`,
    explanation:
      `① 薄める前の [H^+^] ＝ ${concText} mol/L ＝ 1.0×10^-${startPh}^ mol/L なので、pH は ${startPh} です。\n` +
      `② ${factor} 倍に薄めると [H^+^] は ${factor} 分の1（10^-${steps}^ 倍）になるので、pH は ${steps} 大きくなります。\n` +
      `pH ＝ ${startPh} ＋ ${steps} ＝ ${ph}`,
  };
}

// --- 酸と塩基の反応 レベル3 ---------------------------------------------------

function mixedAcidBasePh() {
  const combos = [
    { conc: 0.1, acidVol: 55, baseVol: 45, ph: 2 },
    { conc: 0.1, acidVol: 45, baseVol: 55, ph: 12 },
    { conc: 0.01, acidVol: 55, baseVol: 45, ph: 3 },
    { conc: 0.01, acidVol: 45, baseVol: 55, ph: 11 },
    { conc: 0.1, acidVol: 110, baseVol: 90, ph: 2 },
    { conc: 0.1, acidVol: 90, baseVol: 110, ph: 12 },
  ];
  const { conc, acidVol, baseVol, ph } = pick(combos);
  const acidMol = conc * (acidVol / 1000);
  const baseMol = conc * (baseVol / 1000);
  const excess = Math.abs(acidMol - baseMol);
  const totalVol = acidVol + baseVol;
  const excessConc = excess / (totalVol / 1000);
  const acidExcess = acidMol > baseMol;
  const ion = acidExcess ? "H^+^" : "OH^-^";
  const exponent = Math.round(-Math.log10(excessConc));
  return {
    kind: "calc", category: "混合溶液のpH",
    prompt: `25℃で、${fmt(conc)} mol/L の塩酸 ${acidVol} mL と ${fmt(conc)} mol/L の水酸化ナトリウム水溶液 ${baseVol} mL を混ぜた。混合後の溶液の pH はいくつか。`,
    unit: null, choices: null, answerValue: ph, answerChoice: null,
    correctAnswerText: `pH ${ph}`,
    explanation:
      `① H^+^ の物質量 ＝ ${fmt(conc)} × ${fmt(acidVol / 1000)} ＝ ${fmt(acidMol)} mol\n` +
      `OH^-^ の物質量 ＝ ${fmt(conc)} × ${fmt(baseVol / 1000)} ＝ ${fmt(baseMol)} mol\n` +
      `② 中和後に残る ${ion} ＝ ${fmt(Math.max(acidMol, baseMol))} − ${fmt(Math.min(acidMol, baseMol))} ＝ ${fmt(excess)} mol\n` +
      `③ 混合後の体積は ${acidVol} ＋ ${baseVol} ＝ ${totalVol} mL なので、\n` +
      `[${ion}] ＝ ${fmt(excess)} mol ÷ ${fmt(totalVol / 1000)} L ＝ 1.0×10^-${exponent}^ mol/L\n` +
      (acidExcess
        ? `よって pH ＝ ${ph} です。`
        : `25℃では [H^+^] ＝ 1.0×10^-14^ ÷ 1.0×10^-${exponent}^ ＝ 1.0×10^-${ph}^ mol/L なので、pH ＝ ${ph} です。`),
  };
}

function backTitration(opts) {
  // CaCO3 + excess HCl, leftover HCl back-titrated with NaOH.
  const combos = [
    { hclConc: 0.5, hclVol: 100, naohConc: 0.5, naohVol: 20, sampleMass: 2.5 },
    { hclConc: 0.5, hclVol: 100, naohConc: 0.5, naohVol: 40, sampleMass: 2.0 },
    { hclConc: 1.0, hclVol: 50, naohConc: 0.5, naohVol: 20, sampleMass: 2.5 },
    { hclConc: 0.2, hclVol: 100, naohConc: 0.1, naohVol: 40, sampleMass: 1.0 },
  ];
  const { hclConc, hclVol, naohConc, naohVol, sampleMass } = pick(combos);
  const hclTotal = hclConc * (hclVol / 1000);
  const hclLeft = naohConc * (naohVol / 1000);
  const hclUsed = hclTotal - hclLeft;
  const caco3Mol = hclUsed / 2;
  const caco3Mass = caco3Mol * 100;
  const purity = (caco3Mass / sampleMass) * 100;
  const askPurity = Math.random() < 0.5;
  return {
    kind: "calc", category: "逆滴定", needsAtomicWeights: true,
    prompt:
      `炭酸カルシウム（CaCO~3~${molarMassLabel(100, opts.showMolarMass)}）を含む試料 ${fmt(sampleMass)} g に、${fmt(hclConc)} mol/L の塩酸 ${hclVol} mL を加えて完全に反応させた。` +
      `残った塩酸を ${fmt(naohConc)} mol/L の水酸化ナトリウム水溶液で滴定したところ、${naohVol} mL でちょうど中和した。` +
      (askPurity ? `試料中の CaCO~3~ の純度は何 % か。` : `試料中の CaCO~3~ は何 g か。`) +
      `\nCaCO~3~ ＋ 2HCl → CaCl~2~ ＋ CO~2~ ＋ H~2~O`,
    unit: askPurity ? "%" : "g", choices: null,
    answerValue: askPurity ? purity : caco3Mass, answerChoice: null,
    correctAnswerText: askPurity ? `${fmt(purity)} %` : `${fmt(caco3Mass)} g`,
    explanation:
      `${molarMassNote("CaCO~3~", opts.showMolarMass)}① 加えた HCl の物質量 ＝ ${fmt(hclConc)} × ${fmt(hclVol / 1000)} ＝ ${fmt(hclTotal)} mol\n` +
      `② 残った HCl は NaOH と中和するので、その物質量は\n` +
      `${fmt(naohConc)} × ${fmt(naohVol / 1000)} ＝ ${fmt(hclLeft)} mol\n` +
      `③ CaCO~3~ と反応した HCl ＝ ${fmt(hclTotal)} − ${fmt(hclLeft)} ＝ ${fmt(hclUsed)} mol\n` +
      `反応式の係数比 CaCO~3~ ： HCl ＝ 1 ： 2 より、CaCO~3~ の物質量 ＝ ${fmt(hclUsed)} ÷ 2 ＝ ${fmt(caco3Mol)} mol\n` +
      `質量 ＝ ${fmt(caco3Mol)} mol × 100 g/mol ＝ ${fmt(caco3Mass)} g` +
      (askPurity ? `\n④ 純度 ＝ ${fmt(caco3Mass)} ÷ ${fmt(sampleMass)} × 100 ＝ ${fmt(purity)} %` : ""),
  };
}

function weakAcidIonization() {
  const variant = pick(["acetic-ph", "acetic-alpha", "ammonia-ph"]);
  if (variant === "ammonia-ph") {
    return {
      kind: "calc", category: "弱酸・弱塩基の電離",
      prompt: `25℃で、0.10 mol/L のアンモニア水（弱塩基）の電離度が 0.010 のとき、この水溶液の pH はいくつか。`,
      unit: null, choices: null, answerValue: 11, answerChoice: null,
      correctAnswerText: "pH 11",
      explanation:
        `① [OH^-^] ＝ 濃度 × 電離度 ＝ 0.10 × 0.010 ＝ 1.0×10^-3^ mol/L\n` +
        `② 25℃では [H^+^] ＝ 1.0×10^-14^ ÷ 1.0×10^-3^ ＝ 1.0×10^-11^ mol/L\n` +
        `よって pH ＝ 11 です。`,
    };
  }
  if (variant === "acetic-alpha") {
    return {
      kind: "calc", category: "弱酸・弱塩基の電離",
      prompt: `0.10 mol/L の酢酸水溶液（弱酸）の pH が 3 であった。酢酸の電離度はいくつか。`,
      unit: null, choices: null, answerValue: 0.01, answerChoice: null,
      correctAnswerText: "0.010",
      explanation:
        `① pH 3 より、[H^+^] ＝ 1.0×10^-3^ mol/L です。\n` +
        `② 弱酸では [H^+^] ＝ 濃度 × 電離度 なので、\n` +
        `電離度 ＝ 1.0×10^-3^ ÷ 0.10 ＝ 0.010\n` +
        `（酢酸は約1%しか電離していないことが分かります）`,
    };
  }
  return {
    kind: "calc", category: "弱酸・弱塩基の電離",
    prompt: `0.10 mol/L の酢酸水溶液（弱酸）の電離度が 0.010 のとき、この水溶液の pH はいくつか。`,
    unit: null, choices: null, answerValue: 3, answerChoice: null,
    correctAnswerText: "pH 3",
    explanation:
      `弱酸では [H^+^] ＝ 濃度 × 電離度 です。\n` +
      `[H^+^] ＝ 0.10 × 0.010 ＝ 1.0×10^-3^ mol/L\n` +
      `よって pH ＝ 3 です。同じ濃度の塩酸（pH 1）より酸性が弱いのは、電離度が小さいためです。`,
  };
}

function aliquotTitration(opts) {
  const combos = [
    { totalVol: 250, aliquot: 25, hclConc: 0.1, hclVol: 20 },
    { totalVol: 250, aliquot: 25, hclConc: 0.1, hclVol: 25 },
    { totalVol: 500, aliquot: 25, hclConc: 0.2, hclVol: 20 },
    { totalVol: 200, aliquot: 20, hclConc: 0.1, hclVol: 16 },
  ];
  const { totalVol, aliquot, hclConc, hclVol } = pick(combos);
  const aliquotMol = hclConc * (hclVol / 1000);
  const conc = aliquotMol / (aliquot / 1000);
  const totalMol = conc * (totalVol / 1000);
  const totalMass = totalMol * 40;
  const askMass = Math.random() < 0.5;
  return {
    kind: "calc", category: "中和滴定（分取）", needsAtomicWeights: askMass,
    prompt:
      `水酸化ナトリウム（NaOH${molarMassLabel(40, opts.showMolarMass)}）を水に溶かして ${totalVol} mL の水溶液をつくった。` +
      `この水溶液 ${aliquot} mL を取り、${fmt(hclConc)} mol/L の塩酸で滴定したところ、${hclVol} mL でちょうど中和した。` +
      (askMass ? `最初に溶かした NaOH は何 g か。` : `この水溶液のモル濃度は何 mol/L か。`),
    unit: askMass ? "g" : "mol/L", choices: null,
    answerValue: askMass ? totalMass : conc, answerChoice: null,
    correctAnswerText: askMass ? `${fmt(totalMass)} g` : `${fmt(conc)} mol/L`,
    explanation:
      `${askMass ? molarMassNote("NaOH", opts.showMolarMass) : ""}① 取り分けた ${aliquot} mL 中の NaOH の物質量は、滴定に使った HCl と等しく、\n` +
      `${fmt(hclConc)} mol/L × ${fmt(hclVol / 1000)} L ＝ ${fmt(aliquotMol)} mol\n` +
      `② 水溶液の濃度 ＝ ${fmt(aliquotMol)} mol ÷ ${fmt(aliquot / 1000)} L ＝ ${fmt(conc)} mol/L` +
      (askMass
        ? `\n③ ${totalVol} mL 全体の NaOH ＝ ${fmt(conc)} × ${fmt(totalVol / 1000)} ＝ ${fmt(totalMol)} mol\n` +
          `質量 ＝ ${fmt(totalMol)} mol × 40 g/mol ＝ ${fmt(totalMass)} g`
        : ""),
  };
}

function vinegarMassPercent(opts) {
  const combos = [
    { sampleVol: 10, density: 1.0, naohConc: 0.1, naohVol: 50 },
    { sampleVol: 10, density: 1.0, naohConc: 0.2, naohVol: 25 },
    { sampleVol: 20, density: 1.0, naohConc: 0.1, naohVol: 80 },
    { sampleVol: 5, density: 1.0, naohConc: 0.1, naohVol: 40 },
  ];
  const { sampleVol, density, naohConc, naohVol } = pick(combos);
  const aceticMol = naohConc * (naohVol / 1000);
  const aceticMass = aceticMol * 60;
  const sampleMass = sampleVol * density;
  const percent = (aceticMass / sampleMass) * 100;
  return {
    kind: "calc", category: "中和滴定（応用）", needsAtomicWeights: true,
    prompt: `食酢 ${sampleVol} mL（密度 ${fmt(density)} g/mL）を、${fmt(naohConc)} mol/L の水酸化ナトリウム水溶液で滴定したところ、${naohVol} mL でちょうど中和した。食酢中の酢酸（CH~3~COOH${molarMassLabel(60, opts.showMolarMass)}、1価の酸）の質量パーセント濃度は何 % か。`,
    unit: "%", choices: null, answerValue: percent, answerChoice: null,
    correctAnswerText: `${fmt(percent)} %`,
    explanation:
      `${molarMassNote("CH~3~COOH", opts.showMolarMass)}① 酢酸は1価の酸なので、酢酸の物質量は滴定に使った NaOH と等しく、\n` +
      `${fmt(naohConc)} mol/L × ${fmt(naohVol / 1000)} L ＝ ${fmt(aceticMol)} mol\n` +
      `② 酢酸の質量 ＝ ${fmt(aceticMol)} mol × 60 g/mol ＝ ${fmt(aceticMass)} g\n` +
      `③ 食酢の質量 ＝ ${sampleVol} mL × ${fmt(density)} g/mL ＝ ${fmt(sampleMass)} g\n` +
      `質量パーセント濃度 ＝ ${fmt(aceticMass)} ÷ ${fmt(sampleMass)} × 100 ＝ ${fmt(percent)} %`,
  };
}

function saltMassFormed(opts) {
  const { conc, volMl } = pick([
    { conc: 0.1, volMl: 200 }, { conc: 0.2, volMl: 100 },
    { conc: 0.2, volMl: 200 }, { conc: 0.5, volMl: 200 },
    { conc: 1.0, volMl: 200 }, { conc: 0.5, volMl: 400 },
  ]);
  const mol = conc * (volMl / 1000);
  const mass = mol * 58.5;
  return {
    kind: "calc", category: "中和の量的関係（応用）", needsAtomicWeights: true,
    prompt: `${fmt(conc)} mol/L の塩酸 ${volMl} mL を水酸化ナトリウム水溶液でちょうど中和した。生成する塩化ナトリウム（NaCl${molarMassLabel(58.5, opts.showMolarMass)}）は何 g か。\nHCl ＋ NaOH → NaCl ＋ H~2~O`,
    unit: "g", choices: null, answerValue: mass, answerChoice: null,
    correctAnswerText: `${fmt(mass)} g`,
    explanation:
      `${molarMassNote("NaCl", opts.showMolarMass)}① HCl の物質量 ＝ ${fmt(conc)} mol/L × ${fmt(volMl / 1000)} L ＝ ${fmt(mol)} mol\n` +
      `② 係数比 HCl ： NaCl ＝ 1 ： 1 より、生成する NaCl も ${fmt(mol)} mol です。\n` +
      `③ 質量 ＝ ${fmt(mol)} mol × 58.5 g/mol ＝ ${fmt(mass)} g`,
  };
}

// --- テーマ分割に伴う追加テンプレート -----------------------------------------
// 物質量 L3（旧レベル2）: 粒子数→質量、気体の密度、分子中の原子数
// 溶液の濃度 L1: 体積を求める / L2: 希釈に必要な水、質量%→物質量
// 溶液の濃度 L3: 蒸発（溶解度の問題は出題しない）
// 量的関係 L1: 係数を求める / L2: 質量→気体体積、気体→質量、溶液との反応
// 量的関係 L3: 混合物の組成、気体反応の体積比

function particlesToMass(opts) {
  const s = pick(SUBSTANCES);
  const mol = pick([0.1, 0.2, 0.25, 0.5, 1.0, 1.5, 2.0]);
  const coeff = mol * AVOGADRO;
  const mass = mol * s.molarMass;
  return {
    kind: "calc", category: "物質量（2段階）",
    prompt: `${s.name}（${s.formula}${molarMassLabel(s.molarMass, opts.showMolarMass)}）の粒子が ${fmtParticleCount(coeff)} 個ある。質量は何 g か。`,
    unit: "g", choices: null, answerValue: mass, answerChoice: null,
    correctAnswerText: `${fmt(mass)} g`,
    explanation:
      `${molarMassNote(s.formula, opts.showMolarMass)}① 物質量 ＝ ${fmtParticleCount(coeff)} ÷ ${fmtAvogadro()}×10^23^ ＝ ${fmt(mol)} mol\n` +
      `② 質量 ＝ ${fmt(mol)} mol × ${fmt(s.molarMass)} g/mol ＝ ${fmt(mass)} g`,
  };
}

function gasDensity(opts) {
  // Only gases with molar mass 28 g/mol: the density at STP is then
  // exactly 28 / 22.4 = 1.25 g/L, a terminating decimal (other gases
  // would give repeating decimals).
  const s = pick([
    { name: "窒素", formula: "N~2~", molarMass: 28 },
    { name: "一酸化炭素", formula: "CO", molarMass: 28 },
    { name: "エチレン", formula: "C~2~H~4~", molarMass: 28 },
  ]);
  const density = s.molarMass / MOLAR_VOLUME; // 1.25 g/L
  if (Math.random() < 0.5) {
    return {
      kind: "calc", category: "気体の密度",
      prompt: `標準状態における${s.name}（${s.formula}${molarMassLabel(s.molarMass, opts.showMolarMass)}）の密度は何 g/L か。`,
      unit: "g/L", choices: null, answerValue: density, answerChoice: null,
      correctAnswerText: `${fmt(density)} g/L`,
      explanation:
        `${molarMassNote(s.formula, opts.showMolarMass)}標準状態では気体 1 mol の体積は 22.4 L で、その質量はモル質量 ${fmt(s.molarMass)} g です。\n` +
        `密度 ＝ ${fmt(s.molarMass)} g ÷ 22.4 L ＝ ${fmt(density)} g/L`,
    };
  }
  const vol = pick([5.6, 11.2, 22.4, 44.8]);
  const mass = density * vol;
  return {
    kind: "calc", category: "気体の密度",
    prompt: `標準状態で密度が ${fmt(density)} g/L の${s.name}（${s.formula}）${fmt(vol)} L の質量は何 g か。`,
    unit: "g", choices: null, answerValue: mass, answerChoice: null,
    correctAnswerText: `${fmt(mass)} g`,
    explanation:
      `質量 ＝ 密度 × 体積 ＝ ${fmt(density)} g/L × ${fmt(vol)} L ＝ ${fmt(mass)} g\n` +
      `（物質量で考えると ${fmt(vol)} L ÷ 22.4 L/mol ＝ ${fmt(vol / MOLAR_VOLUME)} mol で、` +
      `${s.formula} のモル質量 ${fmt(s.molarMass)} g/mol を掛けても同じ値になります）`,
  };
}

function atomCountInMolecule() {
  const cases = [
    { name: "水", formula: "H~2~O", atom: "H", perMolecule: 2 },
    { name: "メタン", formula: "CH~4~", atom: "H", perMolecule: 4 },
    { name: "アンモニア", formula: "NH~3~", atom: "H", perMolecule: 3 },
    { name: "二酸化炭素", formula: "CO~2~", atom: "O", perMolecule: 2 },
    { name: "グルコース", formula: "C~6~H~12~O~6~", atom: "C", perMolecule: 6 },
    { name: "硫酸", formula: "H~2~SO~4~", atom: "O", perMolecule: 4 },
  ];
  const c = pick(cases);
  const mol = pick([0.1, 0.25, 0.5, 1.0, 2.0]);
  const coeff = mol * c.perMolecule * AVOGADRO;
  return {
    kind: "calc", category: "物質量（2段階）",
    prompt: `${c.name}（${c.formula}）${fmt(mol)} mol に含まれる ${c.atom} 原子の数は何個か。（答えは a×10^n^ 個の形で、a が1以上10未満になるように入力）`,
    unit: "個", choices: null, answerValue: coeff * 10 ** 23, answerChoice: null,
    correctAnswerText: `${fmtParticleCount(coeff)} 個`,
    explanation:
      `① ${c.name}1分子には ${c.atom} 原子が ${c.perMolecule} 個含まれます。\n` +
      `${c.atom} 原子の物質量 ＝ ${fmt(mol)} mol × ${c.perMolecule} ＝ ${fmt(mol * c.perMolecule)} mol\n` +
      `② 原子数 ＝ ${fmt(mol * c.perMolecule)} × ${fmtAvogadro()}×10^23^ ＝ ${fmtParticleCount(coeff)} 個`,
  };
}

function volumeFromConcentration() {
  const s = pick(SOLUBLE);
  const conc = pick([0.1, 0.2, 0.5, 1.0, 2.0]);
  const volMl = pick([50, 100, 200, 250, 500]);
  const mol = conc * (volMl / 1000);
  return {
    kind: "calc", category: "モル濃度",
    prompt: `${s.name}（${s.formula}）${fmt(mol)} mol を含む ${fmt(conc)} mol/L の水溶液の体積は何 mL か。`,
    unit: "mL", choices: null, answerValue: volMl, answerChoice: null,
    correctAnswerText: `${volMl} mL`,
    explanation:
      `体積（L）＝ 溶質の物質量（mol）÷ モル濃度（mol/L）\n` +
      `＝ ${fmt(mol)} ÷ ${fmt(conc)} ＝ ${fmt(volMl / 1000)} L ＝ ${volMl} mL`,
  };
}

function dilutionWaterVolume() {
  const s = pick(SOLUBLE);
  const conc1 = pick([0.5, 1.0, 2.0]);
  const vol1 = pick([25, 50, 100]);
  const factor = pick([2, 4, 5, 10]);
  const vol2 = vol1 * factor;
  const conc2 = conc1 / factor;
  const water = vol2 - vol1;
  return {
    kind: "calc", category: "溶液の希釈",
    prompt: `${fmt(conc1)} mol/L の${s.name}（${s.formula}）水溶液 ${vol1} mL を ${fmt(conc2)} mol/L に薄めるには、水を何 mL 加えればよいか。`,
    unit: "mL", choices: null, answerValue: water, answerChoice: null,
    correctAnswerText: `${water} mL`,
    explanation:
      `① 溶質の物質量は変わりません。${fmt(conc1)} × ${fmt(vol1 / 1000)} ＝ ${fmt(conc1 * vol1 / 1000)} mol\n` +
      `② 薄めた後の体積 ＝ ${fmt(conc1 * vol1 / 1000)} mol ÷ ${fmt(conc2)} mol/L ＝ ${fmt(vol2 / 1000)} L ＝ ${vol2} mL\n` +
      `③ 加える水 ＝ ${vol2} − ${vol1} ＝ ${water} mL`,
  };
}

function massPercentToMol(opts) {
  // Curated combinations so the amount is a tidy terminating decimal
  // (e.g. NaCl would give repeating decimals for most percentages).
  const c = pick([
    { name: "水酸化ナトリウム", formula: "NaOH", molarMass: 40, percent: 10, solutionMass: 200 },
    { name: "水酸化ナトリウム", formula: "NaOH", molarMass: 40, percent: 20, solutionMass: 100 },
    { name: "水酸化ナトリウム", formula: "NaOH", molarMass: 40, percent: 5, solutionMass: 400 },
    { name: "水酸化ナトリウム", formula: "NaOH", molarMass: 40, percent: 10, solutionMass: 100 },
    { name: "グルコース", formula: "C~6~H~12~O~6~", molarMass: 180, percent: 10, solutionMass: 180 },
    { name: "グルコース", formula: "C~6~H~12~O~6~", molarMass: 180, percent: 20, solutionMass: 180 },
    { name: "グルコース", formula: "C~6~H~12~O~6~", molarMass: 180, percent: 5, solutionMass: 360 },
    { name: "水酸化カリウム", formula: "KOH", molarMass: 56, percent: 10, solutionMass: 140 },
    { name: "水酸化カリウム", formula: "KOH", molarMass: 56, percent: 20, solutionMass: 140 },
  ]);
  const soluteMass = (c.solutionMass * c.percent) / 100;
  const mol = soluteMass / c.molarMass;
  return {
    kind: "calc", category: "質量パーセント濃度（2段階）",
    prompt: `質量パーセント濃度 ${c.percent} % の${c.name}（${c.formula}${molarMassLabel(c.molarMass, opts.showMolarMass)}）水溶液 ${c.solutionMass} g に含まれる${c.name}は何 mol か。`,
    unit: "mol", choices: null, answerValue: mol, answerChoice: null,
    correctAnswerText: `${fmt(mol)} mol`,
    explanation:
      `${molarMassNote(c.formula, opts.showMolarMass)}① 溶質の質量 ＝ ${c.solutionMass} g × ${c.percent} ÷ 100 ＝ ${fmt(soluteMass)} g\n` +
      `② 物質量 ＝ ${fmt(soluteMass)} g ÷ ${fmt(c.molarMass)} g/mol ＝ ${fmt(mol)} mol`,
  };
}

function evaporationConcentration() {
  const s = pick([
    { name: "塩化ナトリウム", formula: "NaCl" },
    { name: "グルコース", formula: "C~6~H~12~O~6~" },
  ]);
  const combos = [
    { solute: 10, total: 200, evaporated: 100 },
    { solute: 20, total: 200, evaporated: 100 },
    { solute: 15, total: 300, evaporated: 100 },
    { solute: 25, total: 250, evaporated: 150 },
    { solute: 30, total: 500, evaporated: 200 },
  ];
  const { solute, total, evaporated } = pick(combos);
  const after = total - evaporated;
  const percent = (solute / after) * 100;
  return {
    kind: "calc", category: "濃度の変化（蒸発）",
    prompt: `${s.name}（${s.formula}）${solute} g を含む水溶液 ${total} g から、水だけを ${evaporated} g 蒸発させた。残った水溶液の質量パーセント濃度は何 % か。`,
    unit: "%", choices: null, answerValue: percent, answerChoice: null,
    correctAnswerText: `${fmt(percent)} %`,
    explanation:
      `蒸発するのは水だけなので、溶質の質量 ${solute} g は変わりません。\n` +
      `残った溶液の質量 ＝ ${total} − ${evaporated} ＝ ${after} g\n` +
      `質量パーセント濃度 ＝ ${solute} ÷ ${after} × 100 ＝ ${fmt(percent)} %`,
  };
}

function coefficientQuestion() {
  const cases = [
    { equation: "aCH~4~ ＋ bO~2~ → cCO~2~ ＋ dH~2~O", coeffs: { a: 1, b: 2, c: 1, d: 2 }, ask: "b" },
    { equation: "aC~2~H~6~ ＋ bO~2~ → cCO~2~ ＋ dH~2~O", coeffs: { a: 2, b: 7, c: 4, d: 6 }, ask: "b" },
    { equation: "aNH~3~ ＋ bO~2~ → cNO ＋ dH~2~O", coeffs: { a: 4, b: 5, c: 4, d: 6 }, ask: "b" },
    { equation: "aAl ＋ bO~2~ → cAl~2~O~3~", coeffs: { a: 4, b: 3, c: 2 }, ask: "a" },
    { equation: "aFe ＋ bO~2~ → cFe~2~O~3~", coeffs: { a: 4, b: 3, c: 2 }, ask: "c" },
    { equation: "aC~3~H~8~ ＋ bO~2~ → cCO~2~ ＋ dH~2~O", coeffs: { a: 1, b: 5, c: 3, d: 4 }, ask: "d" },
  ];
  const c = pick(cases);
  const answer = c.coeffs[c.ask];
  const solved = c.equation.replace(/[abcd]/g, (m) => {
    const v = c.coeffs[m];
    return v === 1 ? "" : String(v);
  });
  return {
    kind: "calc", category: "化学反応式の係数",
    prompt: `次の化学反応式の係数を、最も簡単な整数比で表したとき、${c.ask} の値はいくつか。\n${c.equation}`,
    unit: null, choices: null, answerValue: answer, answerChoice: null,
    correctAnswerText: `${c.ask} ＝ ${answer}`,
    explanation:
      `両辺で各原子の数が等しくなるように係数を決めます。\n` +
      `完成した反応式は ${solved} となり、${c.ask} ＝ ${answer} です。`,
  };
}

function stoichMassToGasVolume(opts) {
  const cases = [
    { equation: "CaCO~3~ ＋ 2HCl → CaCl~2~ ＋ CO~2~ ＋ H~2~O",
      givenName: "炭酸カルシウム", givenFormula: "CaCO~3~", givenMolarMass: 100, givenCoeff: 1,
      gasName: "二酸化炭素", gasFormula: "CO~2~", gasCoeff: 1 },
    { equation: "Zn ＋ 2HCl → ZnCl~2~ ＋ H~2~",
      givenName: "亜鉛", givenFormula: "Zn", givenMolarMass: 65, givenCoeff: 1,
      gasName: "水素", gasFormula: "H~2~", gasCoeff: 1 },
    { equation: "2H~2~O~2~ → 2H~2~O ＋ O~2~",
      givenName: "過酸化水素", givenFormula: "H~2~O~2~", givenMolarMass: 34, givenCoeff: 2,
      gasName: "酸素", gasFormula: "O~2~", gasCoeff: 1 },
    { equation: "Mg ＋ 2HCl → MgCl~2~ ＋ H~2~",
      givenName: "マグネシウム", givenFormula: "Mg", givenMolarMass: 24, givenCoeff: 1,
      gasName: "水素", gasFormula: "H~2~", gasCoeff: 1 },
  ];
  const c = pick(cases);
  const givenMol = pick([0.1, 0.2, 0.25, 0.5, 1.0]);
  const givenMass = givenMol * c.givenMolarMass;
  const gasMol = (givenMol * c.gasCoeff) / c.givenCoeff;
  const vol = gasMol * 22.4;
  return {
    kind: "calc", category: "化学反応式の量的関係",
    prompt: `次の反応で、${c.givenName}（${c.givenFormula}${molarMassLabel(c.givenMolarMass, opts.showMolarMass)}）${fmt(givenMass)} g がすべて反応すると、${c.gasName}（${c.gasFormula}）は標準状態で何 L 発生するか。\n${c.equation}`,
    unit: "L", choices: null, answerValue: vol, answerChoice: null,
    correctAnswerText: `${fmt(vol)} L`,
    explanation:
      `${molarMassNote(c.givenFormula, opts.showMolarMass)}① ${c.givenName}の物質量 ＝ ${fmt(givenMass)} g ÷ ${c.givenMolarMass} g/mol ＝ ${fmt(givenMol)} mol\n` +
      `② 係数比 ${c.givenFormula} ： ${c.gasFormula} ＝ ${c.givenCoeff} ： ${c.gasCoeff} より、\n` +
      `${c.gasName}の物質量 ＝ ${fmt(givenMol)} × ${c.gasCoeff}/${c.givenCoeff} ＝ ${fmt(gasMol)} mol\n` +
      `③ 体積 ＝ ${fmt(gasMol)} mol × 22.4 L/mol ＝ ${fmt(vol)} L`,
  };
}

function stoichGasToMass(opts) {
  const cases = [
    { equation: "CH~4~ ＋ 2O~2~ → CO~2~ ＋ 2H~2~O",
      gasName: "メタン", gasFormula: "CH~4~", gasCoeff: 1,
      targetName: "二酸化炭素", targetFormula: "CO~2~", targetCoeff: 1, targetMolarMass: 44 },
    { equation: "2H~2~ ＋ O~2~ → 2H~2~O",
      gasName: "酸素", gasFormula: "O~2~", gasCoeff: 1,
      targetName: "水", targetFormula: "H~2~O", targetCoeff: 2, targetMolarMass: 18 },
    { equation: "N~2~ ＋ 3H~2~ → 2NH~3~",
      gasName: "水素", gasFormula: "H~2~", gasCoeff: 3,
      targetName: "アンモニア", targetFormula: "NH~3~", targetCoeff: 2, targetMolarMass: 17 },
  ];
  const c = pick(cases);
  const extent = pick([0.25, 0.5, 1.0]);
  const gasMol = c.gasCoeff * extent;
  const vol = gasMol * 22.4;
  const targetMol = c.targetCoeff * extent;
  const mass = targetMol * c.targetMolarMass;
  return {
    kind: "calc", category: "化学反応式の量的関係",
    prompt: `次の反応で、標準状態の${c.gasName}（${c.gasFormula}）${fmt(vol)} L がすべて反応すると、${c.targetName}（${c.targetFormula}${molarMassLabel(c.targetMolarMass, opts.showMolarMass)}）は何 g 生成するか。\n${c.equation}`,
    unit: "g", choices: null, answerValue: mass, answerChoice: null,
    correctAnswerText: `${fmt(mass)} g`,
    explanation:
      `${molarMassNote(c.targetFormula, opts.showMolarMass)}① ${c.gasName}の物質量 ＝ ${fmt(vol)} L ÷ 22.4 L/mol ＝ ${fmt(gasMol)} mol\n` +
      `② 係数比 ${c.gasFormula} ： ${c.targetFormula} ＝ ${c.gasCoeff} ： ${c.targetCoeff} より、\n` +
      `${c.targetName}の物質量 ＝ ${fmt(gasMol)} × ${c.targetCoeff}/${c.gasCoeff} ＝ ${fmt(targetMol)} mol\n` +
      `③ 質量 ＝ ${fmt(targetMol)} mol × ${c.targetMolarMass} g/mol ＝ ${fmt(mass)} g`,
  };
}

function stoichSolutionReaction() {
  // Metal + acid solution -> H2 volume (acid amount from concentration).
  const metals = [
    { name: "亜鉛", formula: "Zn", equation: "Zn ＋ 2HCl → ZnCl~2~ ＋ H~2~" },
    { name: "マグネシウム", formula: "Mg", equation: "Mg ＋ 2HCl → MgCl~2~ ＋ H~2~" },
  ];
  const m = pick(metals);
  const conc = pick([0.5, 1.0, 2.0]);
  const volMl = pick([50, 100, 200]);
  const hclMol = conc * (volMl / 1000);
  const h2Mol = hclMol / 2;
  const h2Vol = h2Mol * 22.4;
  return {
    kind: "calc", category: "化学反応式の量的関係（溶液）",
    prompt: `十分な量の${m.name}（${m.formula}）に、${fmt(conc)} mol/L の塩酸 ${volMl} mL を加えた。発生する水素（H~2~）は標準状態で何 L か。\n${m.equation}`,
    unit: "L", choices: null, answerValue: h2Vol, answerChoice: null,
    correctAnswerText: `${fmt(h2Vol)} L`,
    explanation:
      `① HCl の物質量 ＝ ${fmt(conc)} mol/L × ${fmt(volMl / 1000)} L ＝ ${fmt(hclMol)} mol\n` +
      `② 係数比 HCl ： H~2~ ＝ 2 ： 1 より、H~2~ の物質量 ＝ ${fmt(hclMol)} ÷ 2 ＝ ${fmt(h2Mol)} mol\n` +
      `③ 体積 ＝ ${fmt(h2Mol)} mol × 22.4 L/mol ＝ ${fmt(h2Vol)} L`,
  };
}

function stoichReactantMassNeeded(opts) {
  const cases = [
    { equation: "CaCO~3~ ＋ 2HCl → CaCl~2~ ＋ CO~2~ ＋ H~2~O",
      productName: "二酸化炭素", productFormula: "CO~2~", productMolarMass: 44, productCoeff: 1,
      reactantName: "炭酸カルシウム", reactantFormula: "CaCO~3~", reactantMolarMass: 100, reactantCoeff: 1 },
    { equation: "2H~2~ ＋ O~2~ → 2H~2~O",
      productName: "水", productFormula: "H~2~O", productMolarMass: 18, productCoeff: 2,
      reactantName: "酸素", reactantFormula: "O~2~", reactantMolarMass: 32, reactantCoeff: 1 },
    { equation: "Zn ＋ 2HCl → ZnCl~2~ ＋ H~2~",
      productName: "水素", productFormula: "H~2~", productMolarMass: 2, productCoeff: 1,
      reactantName: "亜鉛", reactantFormula: "Zn", reactantMolarMass: 65, reactantCoeff: 1 },
  ];
  const c = pick(cases);
  const productMol = pick([0.1, 0.2, 0.5, 1.0, 2.0]);
  const productMass = productMol * c.productMolarMass;
  const reactantMol = (productMol * c.reactantCoeff) / c.productCoeff;
  const reactantMass = reactantMol * c.reactantMolarMass;
  return {
    kind: "calc", category: "化学反応式の量的関係",
    prompt: `次の反応で、${c.productName}（${c.productFormula}${molarMassLabel(c.productMolarMass, opts.showMolarMass)}）を ${fmt(productMass)} g つくるには、${c.reactantName}（${c.reactantFormula}${molarMassLabel(c.reactantMolarMass, opts.showMolarMass)}）が何 g 必要か。\n${c.equation}`,
    unit: "g", choices: null, answerValue: reactantMass, answerChoice: null,
    correctAnswerText: `${fmt(reactantMass)} g`,
    explanation:
      `${molarMassNote(c.productFormula, opts.showMolarMass)}${molarMassNote(c.reactantFormula, opts.showMolarMass)}① ${c.productName}の物質量 ＝ ${fmt(productMass)} g ÷ ${c.productMolarMass} g/mol ＝ ${fmt(productMol)} mol\n` +
      `② 係数比 ${c.reactantFormula} ： ${c.productFormula} ＝ ${c.reactantCoeff} ： ${c.productCoeff} より、\n` +
      `必要な${c.reactantName}の物質量 ＝ ${fmt(productMol)} × ${c.reactantCoeff}/${c.productCoeff} ＝ ${fmt(reactantMol)} mol\n` +
      `③ 質量 ＝ ${fmt(reactantMol)} mol × ${c.reactantMolarMass} g/mol ＝ ${fmt(reactantMass)} g`,
  };
}

function mixtureComposition(opts) {
  // CaCO3 + NaCl mixture; only CaCO3 reacts with HCl giving CO2.
  // Curated pairs so the mass percent is a tidy terminating decimal.
  const { caco3Mol, naclMass } = pick([
    { caco3Mol: 0.05, naclMass: 5 }, { caco3Mol: 0.05, naclMass: 15 },
    { caco3Mol: 0.1, naclMass: 10 }, { caco3Mol: 0.1, naclMass: 30 },
    { caco3Mol: 0.2, naclMass: 5 }, { caco3Mol: 0.2, naclMass: 30 },
    { caco3Mol: 0.1, naclMass: 15 }, { caco3Mol: 0.2, naclMass: 20 },
  ]);
  const caco3Mass = caco3Mol * 100;
  const sampleMass = caco3Mass + naclMass;
  const co2Vol = caco3Mol * 22.4;
  const percent = (caco3Mass / sampleMass) * 100;
  const askPercent = Math.random() < 0.5;
  return {
    kind: "calc", category: "混合物の組成",
    prompt:
      `炭酸カルシウム（CaCO~3~${molarMassLabel(100, opts.showMolarMass)}）と塩化ナトリウム（NaCl）の混合物 ${fmt(sampleMass)} g に十分な量の塩酸を加えたところ、二酸化炭素が標準状態で ${fmt(co2Vol)} L 発生した。` +
      (askPercent ? `混合物中の CaCO~3~ の質量パーセントは何 % か。` : `混合物中の CaCO~3~ は何 g か。`) +
      `（NaCl は塩酸と反応しない）\nCaCO~3~ ＋ 2HCl → CaCl~2~ ＋ CO~2~ ＋ H~2~O`,
    unit: askPercent ? "%" : "g", choices: null,
    answerValue: askPercent ? percent : caco3Mass, answerChoice: null,
    correctAnswerText: askPercent ? `${fmt(percent)} %` : `${fmt(caco3Mass)} g`,
    explanation:
      `${molarMassNote("CaCO~3~", opts.showMolarMass)}① CO~2~ の物質量 ＝ ${fmt(co2Vol)} L ÷ 22.4 L/mol ＝ ${fmt(caco3Mol)} mol\n` +
      `② 係数比 CaCO~3~ ： CO~2~ ＝ 1 ： 1 より、CaCO~3~ も ${fmt(caco3Mol)} mol で、\n` +
      `質量 ＝ ${fmt(caco3Mol)} mol × 100 g/mol ＝ ${fmt(caco3Mass)} g` +
      (askPercent ? `\n③ 質量パーセント ＝ ${fmt(caco3Mass)} ÷ ${fmt(sampleMass)} × 100 ＝ ${fmt(percent)} %` : ""),
  };
}

function gasVolumeRatio() {
  const cases = [
    { equation: "2H~2~ ＋ O~2~ → 2H~2~O（気体）", givenName: "水素", givenCoeff: 2, targetName: "酸素", targetCoeff: 1, verb: "必要な" },
    { equation: "CH~4~ ＋ 2O~2~ → CO~2~ ＋ 2H~2~O（気体）", givenName: "メタン", givenCoeff: 1, targetName: "酸素", targetCoeff: 2, verb: "必要な" },
    { equation: "N~2~ ＋ 3H~2~ → 2NH~3~", givenName: "窒素", givenCoeff: 1, targetName: "アンモニア", targetCoeff: 2, verb: "生成する" },
    { equation: "2CO ＋ O~2~ → 2CO~2~", givenName: "一酸化炭素", givenCoeff: 2, targetName: "二酸化炭素", targetCoeff: 2, verb: "生成する" },
  ];
  const c = pick(cases);
  const givenVol = pick([10, 20, 30, 50, 100]);
  const targetVol = (givenVol * c.targetCoeff) / c.givenCoeff;
  return {
    kind: "calc", category: "気体反応の体積比",
    prompt: `同温・同圧で次の反応が起こるとき、${c.givenName} ${givenVol} L とちょうど反応して${c.verb}${c.targetName}の体積は何 L か。（水は気体として考える）\n${c.equation}`,
    unit: "L", choices: null, answerValue: targetVol, answerChoice: null,
    correctAnswerText: `${fmt(targetVol)} L`,
    explanation:
      `同温・同圧では、気体の体積比は物質量の比（係数比）と等しくなります（アボガドロの法則）。\n` +
      `係数比 ${c.givenName} ： ${c.targetName} ＝ ${c.givenCoeff} ： ${c.targetCoeff} より、\n` +
      `${c.targetName}の体積 ＝ ${givenVol} × ${c.targetCoeff}/${c.givenCoeff} ＝ ${fmt(targetVol)} L`,
  };
}

// --- quiz assembly ----------------------------------------------------------


/**
 * Calculation generators by theme, then by difficulty level (1-3).
 * Themes: 物質量 / 溶液の濃度 / 化学反応式の量的関係 / 酸と塩基の反応.
 *
 * 物質量: level 1 is one-step conversions plus モル質量・分子量・式量
 * questions (molar masses printed). Level 2 is the same conversions
 * without the molar-mass question and without printing molar masses.
 * Level 3 is the two-step conversions, also without printed molar masses.
 * All other themes: level 1 may print molar masses, levels 2-3 never do.
 */
const CALC_GENERATORS = {
  amount: {
    1: [
      massToMol,
      molToMass,
      molToParticles,
      particlesToMol,
      molToGasVolume,
      gasVolumeToMol,
      molarMassQuestion,
    ],
    2: [
      massToMol,
      molToMass,
      molToParticles,
      particlesToMol,
      molToGasVolume,
      gasVolumeToMol,
    ],
    3: [
      massToParticles,
      particlesToMass,
      gasVolumeToMass,
      massToGasVolume,
      gasDensity,
      atomCountInMolecule,
    ],
  },
  concentration: {
    1: [
      concentrationFromMol,
      molFromConcentration,
      concentrationFromMass,
      volumeFromConcentration,
      (opts) => massPercentConcentration(opts, true),
    ],
    2: [
      dilutionConcentration,
      dilutionWaterVolume,
      massPercentConcentration,
      massPercentToMol,
      soluteMassForSolution,
    ],
    3: [
      densityConversion,
      mixingConcentrations,
      evaporationConcentration,
    ],
  },
  stoichiometry: {
    1: [
      (opts) => stoichiometryQuestion("mol", opts),
      (opts) => stoichiometryQuestion("mass", opts),
      (opts) => stoichiometryQuestion("volume", opts),
      coefficientQuestion,
      (opts) => stoichiometryQuestion(undefined, opts),
    ],
    2: [
      stoichMassToMass,
      stoichMassToGasVolume,
      stoichGasToMass,
      stoichSolutionReaction,
      stoichReactantMassNeeded,
    ],
    3: [
      limitingReagentMol,
      limitingReagentMass,
      purityOrYield,
      mixtureComposition,
      gasVolumeRatio,
    ],
  },
  "acid-base": {
    1: [
      phFromHydrogenIon,
      hydrogenIonFromPh,
      phFromHydroxideIon,
      phAfterDilution,
      neutralizationVolume,
      unknownConcentration,
      sulfuricAcidNeutralization,
      hydroxideMassToNeutralize,
      hydrogenIonMoles,
      excessNeutralization,
    ],
    2: [
      phFromStrongAcidConc,
      phFromStrongBaseConc,
      phFromSulfuricConc,
      calciumHydroxideNeutralization,
      unknownSulfuricConcentration,
      naohMassForSulfuric,
      dilutionPhFromConc,
    ],
    3: [
      mixedAcidBasePh,
      backTitration,
      weakAcidIonization,
      aliquotTitration,
      vinegarMassPercent,
      saltMassFormed,
    ],
  },
};


/** Numeric answer check: relative tolerance, significant figures don't matter. */
export function isCalcCorrect(input, answer) {
  if (!Number.isFinite(input)) return false;
  const tolerance = Math.max(Math.abs(answer) * 0.03, 0.005);
  return Math.abs(input - answer) <= tolerance;
}

/** そのテーマに計算問題があるか（テーマ id の妥当性確認用）。 */
export function calcAvailableForUnit(theme) {
  return CALC_GENERATORS[theme] !== undefined;
}

/**
 * 計算問題1セッション分を生成する（レベル3は5問、それ以外は10問）。
 * 生成器の種類をシャッフルして順に使うので、同じ型ばかりにならない。
 * theme / level が不正なら例外を投げる。
 *
 * @param {string} theme "amount" | "concentration" | "stoichiometry" | "acid-base"
 * @param {number} level 1 | 2 | 3
 * @returns {CalcQuestion[]}
 */
export function generateCalcQuiz(theme, level) {
  const gens = CALC_GENERATORS[theme]?.[level];
  if (!gens || gens.length === 0) {
    throw new Error(`unknown calc theme/level: ${theme}/${level}`);
  }
  const count =
    level === 3 ? CALC_RULES.questionsPerQuizLevel3 : CALC_RULES.questionsPerQuiz;
  // レベル1だけ問題文にモル質量を表示してよい（レベル2-3は原子量から求める）。
  const opts = { showMolarMass: level === 1 };
  const questions = [];
  while (questions.length < count) {
    for (const gen of shuffle(gens)) {
      if (questions.length >= count) break;
      const q = gen(opts);
      questions.push({
        category: q.category,
        prompt: q.prompt,
        unit: q.unit,
        reference: referenceFor(theme, level, q),
        answerValue: q.answerValue,
        correctAnswerText: q.correctAnswerText,
        explanation: q.explanation,
      });
    }
  }
  return shuffle(questions);
}

const SUPERSCRIPT_DIGITS = {
  "⁻": "-", "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4",
  "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9",
};

/**
 * 生徒の入力テキストを数値に変換する。解釈できなければ NaN。
 *
 * 受け付ける例:
 *   "1.2×10^24" "12×10^23"（未正規化でも可）"1.2e24" "1.2E+24"
 *   "1.2×10^24個" "6.0×10^23/mol" "1.2×10²⁴" "10^-3"
 *   "0.10 mol/L" "22.4 L" "20 %" "pH 3" "b＝2" "-3" "−3"
 *   全角（"１．２×１０＾２４"）、桁区切りカンマ（"1,200"）、分数（"1/2"）
 * 受け付けない例: "" "abc" "1.2.3" "1e" "1.2×10" "Infinity"
 *
 * @param {string|number} text
 * @returns {number}
 */
export function parseCalcInput(text) {
  if (typeof text === "number") return Number.isFinite(text) ? text : NaN;
  if (typeof text !== "string") return NaN;
  let s = text.trim();
  if (!s) return NaN;
  // 上付き数字（10²⁴、10⁻³）を ^指数 の形に直す（NFKC の前に行う。
  // NFKC は上付き数字を通常の数字に潰してしまうため）。
  s = s.replace(/[⁻⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (m) =>
    "^" + [...m].map((c) => SUPERSCRIPT_DIGITS[c]).join(""));
  // 全角英数字・記号を半角化（１．２×１０＾２４ → 1.2×10^24、ｐＨ → pH 等）。
  s = s.normalize("NFKC");
  s = s.replace(/[−–—]/g, "-").replace(/\s+/g, "");
  // 末尾の補足括弧を落とす（正解表示 "58.5（モル質量は 58.5 g/mol）" 等）。
  s = s.replace(/\([^)]*\)$/, "");
  // マーカー形式の指数 ^24^ → ^24、累乗記号 ** → ^
  s = s.replace(/\^([+-]?\d+)\^/g, "^$1").replace(/\*\*/g, "^");
  // 先頭の "pH" や係数ラベル "b=" を落とす。
  s = s.replace(/^pH/i, "").replace(/^[a-d]=/i, "");
  // 桁区切りカンマ（1,200 / 1,200,000）を落とす。
  s = s.replace(/(\d),(?=\d{3}(?:[^\d]|$))/g, "$1");
  s = s.replace(/(\d),(?=\d{3}(?:[^\d]|$))/g, "$1");
  // 末尾の単位を落とす（長いものから先に判定する）。
  s = s.replace(/(?:mol\/L|g\/mol|g\/L|\/mol|mol|mL|L|g|%|個|℃)$/i, "");

  const num = "[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)";
  // 科学的記数法: 1.2×10^24 / 12*10^23 / 1.2x10^24 / 1.2e24
  let m = s.match(new RegExp(`^(${num})(?:[×✕*xX]10\\^([+-]?\\d+)|[eE]([+-]?\\d+))$`));
  if (m) {
    const value = Number(m[1]) * 10 ** Number(m[2] ?? m[3]);
    return Number.isFinite(value) ? value : NaN;
  }
  // 10^24 / 10^-3（係数1の省略形）
  m = s.match(/^10\^([+-]?\d+)$/);
  if (m) {
    const value = 10 ** Number(m[1]);
    return Number.isFinite(value) ? value : NaN;
  }
  // 分数: 1/2（単位の / は上で除去済み）
  m = s.match(new RegExp(`^(${num})/(\\d+(?:\\.\\d*)?)$`));
  if (m) {
    const denominator = Number(m[2]);
    return denominator === 0 ? NaN : Number(m[1]) / denominator;
  }
  // 通常の数値
  if (new RegExp(`^${num}$`).test(s)) return Number(s);
  return NaN;
}
