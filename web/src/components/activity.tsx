import {
  Banknote, Boxes, Building2, ClipboardList, FileText, Flag, Landmark, PackageCheck, Percent, Receipt, RefreshCw, ShoppingCart, Store, User, Users,
  type LucideIcon,
} from 'lucide-react';

/** What an audit-trail entry is about, drawn as the icon used for that thing elsewhere in the app. */
const ICON: [RegExp, LucideIcon][] = [
  [/expense|bill/, Receipt], [/vendor/, Store], [/labour|attendance|worker/, Users], [/^po$|purchase/, ShoppingCart],
  [/grn|goods/, PackageCheck], [/indent/, ClipboardList], [/stock|inventory/, Boxes], [/bank/, Landmark], [/gst/, Percent],
  [/milestone/, Flag], [/project/, Building2], [/payment|paid/, Banknote], [/user/, User], [/tender/, RefreshCw],
];
export function activityIcon(entity: string): LucideIcon {
  const e = String(entity || '').toLowerCase();
  return ICON.find(([re]) => re.test(e))?.[1] || FileText;
}

/** Done things read as settled, turned-down things as a problem, new entries as waiting on someone. */
export function activityTone(action: string): string {
  const a = String(action || '').toLowerCase();
  if (/reject|turned down|cancel|deactivat/.test(a)) return 'bad';
  if (/approv|paid|received|completed|reconciled|matched|closed/.test(a)) return 'good';
  if (/entered|raised|submitted|asked/.test(a)) return 'wait';
  return 'info';
}

/** "entered expense" reads better as "entered a bill". */
const NOUN: Record<string, string> = { expense: 'bill', po: 'purchase order', grn: 'goods received note', 'gstr-2b': 'GSTR-2B' };
export const entityWord = (entity: string) => NOUN[entity] || entity;
