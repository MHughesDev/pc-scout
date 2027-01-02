import type { ResultRow } from '@pc-scout/core';

export function validatePage(payload: unknown, searchId: string, index: number,
  pages: { size: number; total: number; token: string }): ResultRow[] {
  const result = payload as { searchId: string; token: string; index: number; size: number; total: number; rows: ResultRow[] };
  if (!result || result.searchId !== searchId || result.token !== pages.token || result.index !== index ||
      result.size !== pages.size || result.total !== pages.total || !Array.isArray(result.rows) ||
      result.rows.length !== Math.min(pages.size, pages.total - index * pages.size) ||
      new Set(result.rows.map(row => row.id)).size !== result.rows.length) throw new Error('Page mismatch');
  return result.rows;
}
