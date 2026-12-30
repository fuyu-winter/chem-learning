// 公開用設定（publishable key は公開してよいキー。service_role key は絶対に書かない）
export const SUPABASE_URL = "https://yprqwxyxlxddenuihxid.supabase.co";
export const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_xjimE3R-3zvdS_NhpEbPUA_ZT6pABQk";

// 学校ドメイン。ログイン画面のアカウント候補を絞るヒント（hd）に使う。
// 本当の制限はサーバー側トリガ（app_config.allowed_email_domains）で行う。
// 一般公開時は null にするとヒントを外せる。
export const SCHOOL_DOMAIN_HINT = "biblos.ac.jp";

// 公開版で学校アカウント用ログイン入口（ボタン＋誘導文言）を表示するか。
// 2026-12-31 Fu決定: 将来学内用と学外用を分けて開発するため、公開版では
// ログイン入口を非表示にし、ゲスト＋引き継ぎコードで遊ぶ形にする。
// ログイン機能・認証・データ自体は残すので、すでにログイン済みの端末では
// ログイン状態・先生用ダッシュボード・ログアウトがそのまま使える。
// 入口を戻すときは true にする（学内用を分けるときは学内用だけ true）。
export const SHOW_SCHOOL_LOGIN = false;

// ゲストデータの localStorage キー
// 形式: { version, coins, protons, ownedCards: {cardId: copies},
//         answerHistory: [{category, subject, unit, level, isCorrect, answeredAt}],
//         packsOpened, createdAt }
export const GUEST_STORAGE_KEY = "chem-card-quiz:guest:v1";

// 発行済み引き継ぎコードの保存キー（再発行時に旧コードを失効させるため。
// このブラウザにだけ保存し、サーバーにはコードのハッシュしか置かない）
export const GUEST_TRANSFER_CODE_KEY = "chem-card-quiz:guest-transfer-code:v1";

// 復元直後の保険用キー。コードは1回限りで消費されるため、サーバーから受け取った
// payload をまずここへ保存し、ゲストデータへの反映が終わったら消す。
// 反映に失敗しても、このブラウザに残った payload から再反映できる。
export const GUEST_TRANSFER_RECOVERY_KEY =
  "chem-card-quiz:guest-transfer-recovery:v1";
