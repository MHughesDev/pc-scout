export type Point = [number | null, number | null, number];
export type Row = [number, string, string, string, string | null, string | null, number, string, number | null, Point[], number | null];
export interface Week {
  week: string;
  from: string;
  to: string;
  revision: string;
  stores: string[];
  feeds: { site: string; generated: string; count: number }[];
  rows: Row[];
}
export function loadWeeks(folder?: string | null): { ignored: number; weeks: Week[] };
export function refreshWeek(options?: { week?: string; revision?: string; folder?: string; request?: typeof fetch }):
  Promise<{ week: string; products: number; through: string; revision: string }>;
