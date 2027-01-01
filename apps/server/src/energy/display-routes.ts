import type { FastifyInstance } from 'fastify';
import type { DisplayModel, DisplayPage, DisplayVariant } from '@pc-scout/core';
import { check, sourceFiles, upstream, type Input } from './display-build.js';
import { loadDisplays } from './display-snapshot.js';

const fold = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[×✕]/g, 'x');
const compare = (values: (string | number | null)[]) => new Set(values.filter(v => v !== null)).size > 1;
type Query = { q?: string; code?: string; input?: Input; review?: 'disputed' | 'missing' | 'maker'; offset?: number };

// A variant filter selects codes. Always return all rows for each selected
// code, including conflicting dimensions or a different input technology.
export function displayBook() {
  const { rows, release: { losses, project, credit, license } } = loadDisplays();
  const sources = (['digital', 'analog'] as const).map(input => ({ input, ...sourceFiles[input],
    url: upstream + sourceFiles[input].file }));
  const coverage: DisplayPage['coverage'] = {
    raw: sources.reduce((n, s) => n + s.rows, 0), codes: 0, groups: rows.length, evidence: 0, disputed: 0,
    bothInputs: 0, differentMakers: 0, differentInches: 0, differentResolutions: 0, resolution: 0, diagonal: 0,
    dated: 0, truncatedMakers: 0, losses,
  };
  const variants = new Map<string, DisplayVariant[]>();
  for (const [code, maker, input, resolution, inches, samples, dated, earliest, latest] of rows) {
    coverage.evidence += samples;
    coverage.dated += dated;
    if (inches !== null) coverage.diagonal += samples;
    if (resolution) coverage.resolution += samples;
    if (maker.endsWith('...')) coverage.truncatedMakers += samples;
    if (!variants.has(code)) variants.set(code, []);
    variants.get(code)!.push({ maker, input, resolution, inches, samples, dated, earliest, latest });
  }
  check(coverage.evidence + losses.invalidCode === coverage.raw);
  coverage.codes = variants.size;
  const book = [...variants].map(([code, variants]) => {
    const resolutions = compare(variants.map(v => v.resolution));
    const inches = compare(variants.map(v => v.inches));
    const makerConflict = compare(variants.map(v => v.maker));
    const disputed = resolutions || inches;
    if (disputed) coverage.disputed++;
    if (resolutions) coverage.differentResolutions++;
    if (inches) coverage.differentInches++;
    if (makerConflict) coverage.differentMakers++;
    if (compare(variants.map(v => v.input))) coverage.bothInputs++;
    const text = variants.map(v => fold([code, v.maker, v.resolution, v.inches].join(' ')));
    const samples = variants.reduce((n, v) => n + v.samples, 0);
    return { text, model: { code, variants, samples, disputed, makerConflict } };
  });
  return ({ q, code, input, review, offset = 0 }: Query): DisplayPage => {
    const items: DisplayModel[] = [];
    const terms = fold(q ?? '').split(/\s+/).filter(Boolean);
    let total = 0;
    for (const { text, model } of book) {
      if (code && code.toUpperCase() !== model.code || review === 'disputed' && !model.disputed ||
        review === 'maker' && !model.makerConflict) continue;
      if (!model.variants.some((v, i) => (!input || input === v.input) &&
        (review !== 'missing' || !v.resolution || v.inches === null || v.dated < v.samples) &&
        terms.every(t => text[i]!.includes(t)))) continue;
      if (total++ >= offset && items.length < 15) items.push(model);
    }
    return { coverage, sources, project, credit, license, committed: '2026-01-08T14:26:22Z', total, offset, items };
  };
}

export function registerDisplays(app: FastifyInstance) {
  let search: ReturnType<typeof displayBook> | undefined;
  app.get<{ Querystring: Query }>('/api/display-models', {
    schema: { querystring: { type: 'object', additionalProperties: false, properties: {
      q: { type: 'string', maxLength: 96 }, code: { type: 'string', pattern: '^[a-zA-Z]{3}[a-fA-F0-9]{4}$' },
      input: { type: 'string', enum: ['analog', 'digital'] },
      review: { type: 'string', enum: ['missing', 'disputed', 'maker'] },
      offset: { type: 'integer', minimum: 0, maximum: 100000 },
    } } },
  }, async (request, reply) => {
    try { search ??= displayBook(); }
    catch { return reply.code(503).send({ error: 'Display reference unavailable' }); }
    return search(request.query);
  });
}
