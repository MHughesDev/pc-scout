import type snapshot from '../data/bidprowl-statistics.json';

export type Publication = typeof snapshot;
export const itemNames: Record<string, string> = {
  'cisco-equipment': 'Cisco equipment', chromebook: 'Chromebook', 'computer-monitor': 'Computer monitor',
  'computer-server': 'Computer server', 'dell-latitude': 'Dell Latitude', 'dell-optiplex': 'Dell OptiPlex',
  'hp-laptop': 'HP laptop', macbook: 'MacBook',
};

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export const displayCents = (cents: number) => dollars.format(cents / 100);

export function researchRows(data: Publication, regional: boolean, scope: string, period: string) {
  const source = regional ? data.electronics : data.families;
  const cells = source.cells.map(row => ({
    ...row, label: 'state' in row ? row.state ?? 'Region unspecified' : itemNames[row.item] ?? row.item,
    partial: row.month === data.captured.slice(0, 7),
  }));
  const months = [...new Set(cells.map(row => row.month))].sort().reverse();
  const labels = [...new Set(cells.map(row => row.label))].sort();
  const rows = cells.filter(row => (!scope || row.label === scope) && (!period || row.month === period))
    .sort((a, b) => b.month.localeCompare(a.month) || a.label.localeCompare(b.label));
  return { source, labels, months, rows };
}
