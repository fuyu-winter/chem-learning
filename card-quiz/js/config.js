// 公開用設定（publishable key は公開してよいキー。service_role key は絶対に書かない）
export const SUPABASE_URL = "https://yprqwxyxlxddenuihxid.supabase.co";
export const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_xjimE3R-3zvdS_NhpEbPUA_ZT6pABQk";

// 学校ドメイン。ログイン画面のアカウント候補を絞るヒント（hd）に使う。
// 本当の制限はサーバー側トリガ（app_config.allowed_email_domains）で行う。
// 一般公開時は null にするとヒントを外せる。
export const SCHOOL_DOMAIN_HINT = "biblos.ac.jp";

// ゲストデータの localStorage キー
// 形式: { version, coins, protons, ownedCards: {cardId: copies},
//         answerHistory: [{category, subject, unit, level, isCorrect, answeredAt}],
//         packsOpened, createdAt }
export const GUEST_STORAGE_KEY = "chem-card-quiz:guest:v1";
