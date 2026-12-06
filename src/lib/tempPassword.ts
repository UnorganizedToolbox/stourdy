import { randomInt } from 'crypto';

// 管理者がアカウントを作るときの初期パスワード。読み間違えやすい文字(0/O, 1/l/I など)を除いた
// 英数字から暗号論的乱数で選ぶ。本人に伝えたあと、設定画面で変更してもらう前提。
const ALPHABET = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateTempPassword(length = 14): string {
  if (length < 8) throw new Error('初期パスワードは8文字以上にしてください');
  let out = '';
  for (let i = 0; i < length; i++) out += ALPHABET[randomInt(ALPHABET.length)];
  // 数字と英字を最低1文字ずつ含める(Supabase のパスワード要件を強めている場合に備える)
  if (!/[0-9]/.test(out) || !/[a-zA-Z]/.test(out)) return generateTempPassword(length);
  return out;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(email: string): boolean {
  return EMAIL_RE.test(email) && email.length <= 254;
}
