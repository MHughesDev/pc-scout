export type Point = [number | null, number | null, number];
export type Row = [number, string, string, string, string | null, string | null, number, string, number | null, Point[], number | null];
export interface PriceContext {
  shops: (number | null)[]; model: string | null; launchCents: number | null; listCents: number | null;
  low30: number | null; high30: number | null; stocked30: number | null; daysAtClose: number | null;
}
export interface Week {
  depth?: Record<number, PriceContext>;
  week: string;
  from: string;
  to: string;
  revision: string;
  stores: string[];
  feeds: { site: string; generated: string; count: number }[];
  rows: Row[];
}
export function directory(): string;
export function archiveVersion(folder?: string | null): string;
export function loadWeeks(folder?: string | null): {
  ignored: number; weeks: Week[]; retention: { loaded: number; omitted: number; limit: number };
};
interface RefreshOptions { revision?: string; folder?: string; request?: typeof fetch; now?: () => number }
interface InstalledWeek { changed: boolean; week: string; products: number; through: string; revision: string; observations: number }
export function refreshWeek(options?: RefreshOptions & { week?: string }): Promise<InstalledWeek & { cached: boolean }>;
export function catchUp(options?: RefreshOptions & {
  signal?: AbortSignal; onInstalled?: (installed: number, remaining: number) => void;
}): Promise<{
  cached: boolean; revision: string; latest: string; installed: InstalledWeek[]; remaining: string[];
}>;

interface DeepPlanOptions extends RefreshOptions {
  from: string; through: string; revision: string; signal?: AbortSignal; preview?: boolean; corrections?: string[];
}
export function deepCatchUp(options: DeepPlanOptions): Promise<{
  revision: string; latest: string | null; requests: number; cached: boolean;
  present: string[]; unsupported: string[]; blocked: { week: string; reason: string }[];
  missing: string[]; remaining: string[]; unchanged: string[];
  installed: (InstalledWeek & { delta: { added: number; corrected: number; unchanged: number; withdrawn: number } })[];
}>;
