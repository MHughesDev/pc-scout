import { createHash } from 'node:crypto';

export const revision = '9c0c1bffc9c0f1cb2044115149a5ecb1652803f8';
export const upstream = 'https://github.com/linuxhw/EDID/blob/' + revision + '/';
export const sourceFiles = {
  digital: { file: 'DigitalDisplay.md', rows: 38807, retrievedAt: '2027-01-01T19:20:49.420Z',
    sha256: '6622d4b09814ea8302a27b71fbc04205f4fb6d7e700aad4a7d7159c7b76572f0' },
  analog: { file: 'AnalogDisplay.md', rows: 10820, retrievedAt: '2027-01-01T19:20:52.948Z',
    sha256: '3fcc6af6925481af5ab41719e859c12005f5283ec2dbe91fb3def422bf617c87' },
};
export const licenseDigest = '4014722237c90b6f8effc35b6e04a47815c03ef14ee24683d6c1dfd0b9b644d0';
export const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
export type Input = keyof typeof sourceFiles;
export type Panel = [code: string, maker: string, input: Input, resolution: string | null, inches: number | null,
  samples: number, dated: number, earliest: number | null, latest: number | null];

export function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid display model publication');
}

// Only count support within identical manufacturer label, code, connection
// and reported measurements. Different years contribute to a range.
export function summarizeDisplays(tables: Record<Input, string>) {
  const groups = new Map<string, Panel>();
  const seen = new Set<string>();
  const losses = { invalidCode: 0, invalidResolution: 0, invalidInches: 0, invalidYear: 0 };
  const rows = { digital: 0, analog: 0 };
  for (const input of ['digital', 'analog'] as const) {
    const lines = tables[input].split(/\r?\n/).filter(line => line.startsWith('|'));
    check(lines.shift()?.replace(/\s/g, '') === '|MFG|Model|Name|Res|Inch|Made|ID|' && /^\|[-|]+$/.test(lines.shift() ?? ''));
    for (const line of lines) {
      rows[input]++;
      // One panel name contains a literal pipe. Read measurements from the
      // right, discarding free-form names and probe links in every case.
      const parts = line.split('|').map(part => part.trim());
      check(parts.length >= 9 && !parts[0] && !parts.at(-1));
      const maker = parts[1]!, code = parts[2]!;
      const [res, diagonal, made, link] = parts.slice(-5) as [string, string, string, string];
      const id = /^\[([A-F0-9]{12})\]/.exec(link)?.[1];
      check(id && !seen.has(id));
      seen.add(id);
      if (!/^[A-Z]{3}[A-F0-9]{4}$/.test(code)) { losses.invalidCode++; continue; }
      check(/^[A-Za-z0-9 ,.()+/#&_-]{1,16}$/.test(maker));
      const resolution = /^[1-9]\d{2,4}x[1-9]\d{2,4}$/.test(res) ? res : null;
      const inches = /^\d{1,3}\.\d$/.test(diagonal) && Number(diagonal) > 0 ? Number(diagonal) : null;
      const year = /^\d{4}$/.test(made) && Number(made) >= 1990 && Number(made) <= 2026 ? Number(made) : null;
      if (res && !resolution) losses.invalidResolution++;
      if (diagonal && !inches) losses.invalidInches++;
      if (made && !year) losses.invalidYear++;
      const key = JSON.stringify([code, maker, input, resolution, inches]);
      const row: Panel = groups.get(key) ?? [code, maker, input, resolution, inches, 0, 0, null, null];
      row[5]++;
      if (year) {
        row[6]++;
        row[7] = Math.min(row[7] ?? year, year);
        row[8] = Math.max(row[8] ?? year, year);
      }
      groups.set(key, row);
    }
  }
  return { rows, losses, panels: [...groups.values()].sort((a, b) => a[0] < b[0] ? -1 : a[0] === b[0] ? 0 : 1) };
}

export function displayParts(rows: Panel[]) {
  const parts: Buffer[] = [];
  let chunk = '';
  for (const row of rows) {
    const line = JSON.stringify(row) + '\n';
    // Accepted labels and all other fields are ASCII.
    if (chunk.length + line.length > 175000) {
      parts.push(Buffer.from(chunk));
      chunk = '';
    }
    chunk += line;
  }
  if (chunk) parts.push(Buffer.from(chunk));
  return parts;
}
