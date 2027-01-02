export interface Rule {
  enabled: boolean;
  newOffers: boolean;
  restocks: boolean;
  dropPercent: number | null;
  target: number | null;
  deadlineMinutes: number | null;
  cooldownMinutes: number;
  quietStart: number | null;
  quietEnd: number | null;
}

export interface Settings { revision: number; searchRevision: number; rule: Rule }
export interface Notice {
  id: number;
  offerId: number;
  name: string;
  title: string;
  latestUrl?: string;
  provider: string;
  read: boolean;
  observedMs: number;
  evidence: string;
  superseded: boolean;
  change: {
    kind: 'new' | 'target' | 'restock' | 'drop' | 'deadline';
    amount: number;
    currency: string;
    basis: 'item' | 'shipped' | 'bid' | 'auction';
    prior?: number;
    deadline?: number;
  };
}
export interface Inbox { items: Notice[]; next: string | null }

const base = '/api/saved-searches/';
export async function localAlerts<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers({ 'x-pc-scout': 'local' });
  if (options.body) headers.set('content-type', 'application/json');
  const response = await fetch(base + path, { ...options, headers, cache: 'no-store' });
  if (response.status === 409) throw new Error('Search or alert settings changed. Refresh the saved searches list.');
  if (response.status === 400) throw new Error('Check alert values. Use two different quiet hours and enable at least one alert type.');
  if (!response.ok) throw new Error('Unable to access local alerts. Try again.');
  return response.status === 204 ? undefined as T : response.json();
}

export function timeInput(minutes: number | null) {
  if (minutes === null) return '';
  return [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, '0')).join(':');
}

export function utcMinutes(time: string) {
  if (!time) return null;
  const [hour, minute] = time.split(':').map(Number);
  return hour! * 60 + minute!;
}

export function evidenceLabel(notice: Pick<Notice, 'evidence' | 'superseded'>) {
  if (notice.evidence === 'explicit_discontinuation') return 'Discontinued by source';
  if (notice.evidence === 'explicit_removal') return 'Removed by source';
  if (notice.evidence === 'zero_quantity' || notice.evidence === 'explicit_unavailability') return 'Unavailable at last check';
  if (notice.evidence === 'elapsed_deadline') return 'End time passed';
  if (notice.superseded) return 'Historical · newer observation available';
  if (notice.evidence === 'expired_window') return 'Historical · stale observation';
  return notice.evidence === 'explicit_active' ? 'Active when observed' : 'Stock unknown';
}
