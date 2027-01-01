import sample from '../data/blender-sample.json' with { type: 'json' };

// Blender Open Data, CC0. A benchmark submission is never a catalog SKU.
// The release, coverage and archive digest travel with the selected rows.
type Submission = [id: string, device: string, version: string, os: string, backend: string, utc: string, score: number];

export const snapshotDate = sample.date;
export const blender = (sample.rows as Submission[]).map(([id, device, version, os, backend, utc, score]) => ({
  device, version, os, backend, utc, score, link: 'https://opendata.blender.org/benchmarks/' + id + '/',
}));
