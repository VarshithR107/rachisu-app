// Money and dates the way an Indian site office writes them.
const full = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const paise = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const num = (n: any, digits = 0) =>
  n == null || n === '' || Number.isNaN(Number(n)) ? '' : new Intl.NumberFormat('en-IN', { maximumFractionDigits: digits }).format(Number(n));

/** ₹4,07,34,586 */
export const inr = (n: any, withPaise = false) =>
  n == null || Number.isNaN(Number(n)) ? '' : `₹${(withPaise ? paise : full).format(Number(n))}`;

/** ₹40.73 Cr, ₹8.03 L, ₹12,400 */
export function short(n: any): string {
  const v = Number(n);
  if (n == null || Number.isNaN(v)) return '';
  const a = Math.abs(v);
  if (a >= 1e10) return `₹${Math.round(v / 1e7).toLocaleString('en-IN')} Cr`;
  if (a >= 1e7) return `₹${(v / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `₹${(v / 1e5).toFixed(2)} L`;
  return `₹${full.format(v)}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 2026-11-24 → 24 Nov 2026 */
export function date(iso: any): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : '';
}
/** 2026-11-24 → 24 Nov */
export function dayMonth(iso: any): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}` : '';
}
/** 2026-11 → Nov 2026 */
export function month(ym: any): string {
  const m = /^(\d{4})-(\d{2})/.exec(String(ym || ''));
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : '';
}
export const monthShort = (ym: string) => MONTHS[Number(ym.slice(5, 7)) - 1];

export function daysBetween(a: string, b: string): number {
  return Math.round((new Date(`${b}T12:00:00`).getTime() - new Date(`${a}T12:00:00`).getTime()) / 864e5);
}
export const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);
export const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
/** masks an account number down to its last four digits */
export const acct = (no: any) => (no ? `ending ${String(no).slice(-4)}` : '');
/** turns a pipeline field key like bid_submission_deadline into words */
export const words = (key: string) => { const s = key.replace(/_/g, ' '); return s.charAt(0).toUpperCase() + s.slice(1); };
