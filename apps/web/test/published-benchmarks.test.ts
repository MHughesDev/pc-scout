import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import video from '../src/data/video-gpu.json' with { type: 'json' };
import { ReleaseResults, VideoResults } from '../src/components/PublishedBenchmarks.js';

test('licensed timings preserve failures, reported test settings and source line numbers without price ranking', () => {
  assert.equal(video.license, 'CC BY 4.0');
  assert.equal(video.rows.length, 70);
  assert.equal(new Set(video.rows.map(r => r.gpu)).size, 5);
  assert.equal(video.rows.filter(r => r.status === 'ok').length, 55);
  assert.ok(video.rows.every((r, i) => r.line === i + 2 && r.minutes > 0 && r.gpu_mem_gib > 0 &&
    r.ram_gib > 0 && !!r.video === (r.status === 'ok')));
  assert.ok(video.rows.some(r => r.settings.includes(',')));
  const html = renderToStaticMarkup(createElement(VideoResults));
  assert.match(html, /Roan Weigert/);
  assert.match(html, /55 completed and 15 failed/);
  assert.match(html, /Peak GPU GiB/);
  assert.match(html, /results.csv#L2/);
  assert.equal((html.match(/>Completed<\/td>/g) ?? []).length, 55);
  assert.doesNotMatch(html, /<video|<img|per dollar/i);
});

test('Blender counts do not double count selected submissions and preserve individual scenes', () => {
  const page = { release: { published: '2024-02-01', eligible: 5, scanned: 6 }, comparison: { sample: 2, sampleDate: '2024-01-01',
    shared: 1, identical: 0, changed: 1, releaseOnly: 4, sampleOnly: 1 }, total: 1,
    items: [{ device: 'Test GPU', version: '4.0.1', backend: 'GPU (CUDA)', platform: 'Linux', submissions: 5, monster: 1,
      junkshop: 2, classroom: 3, lowest: 2, average: 6, highest: 9 }] };
  const html = renderToStaticMarkup(createElement(ReleaseResults, { page }));
  assert.match(html, /5 eligible submissions from 6 source records/);
  assert.match(html, /4 IDs appear only in the import/);
  assert.match(html, /Monster/);
  assert.match(html, /6 · 2–9/);
});
