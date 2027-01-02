import { loadSnapshots, type RecordRow } from '../../energy/snapshot.js';

const decimal = (value: string | undefined) => value &&
  /^\d+(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value)) && Number(value) > 0 ? value : null;
type Configuration = 'minimum' | 'maximum';

/** Runtime columns carry percentages only. Their publication does not
 * identify either the minimum or maximum power configuration. */
export function upsEvidence(row: RecordRow) {
  const ratings = (['minimum','maximum'] as const).map(configuration => ({
    configuration, watts: decimal(row['active_output_power_rating_' + configuration + '_configuration_w']),
    va: decimal(row['apparent_output_power_rating_' + configuration + '_configuration_va']),
  }));
  const runtimes = ([50,100] as const).map(percent => ({
    percent, minutes: decimal(row['energy_storage_system_runtime_at_' + percent + '_load_min']),
  }));
  return { certification: row.pd_id, model: row.model_number, ratings, runtimes };
}

export function upsBook() {
  const snapshot = loadSnapshots().find(s => s.source.id === 'ifxy-2uty')!;
  const rows = snapshot.rows.map(upsEvidence);
  const counts = (['minimum','maximum'] as const).map((configuration, i) => ({ configuration,
    watts: rows.filter(r => r.ratings[i]!.watts !== null).length, va: rows.filter(r => r.ratings[i]!.va !== null).length }));
  const tested = ([50,100] as const).map((percent,i) => ({ percent,
    rows: rows.filter(r => r.runtimes[i]!.minutes !== null).length }));
  return { source: snapshot.source, counts, tested, rows };
}

export function compareUps(row: ReturnType<typeof upsEvidence>, request: {
  configuration: Configuration; watts: number; va: number; loadPercent: number; minutes: number;
}) {
  const rating = row.ratings.find(r => r.configuration === request.configuration);
  const runtime = row.runtimes.find(r => r.percent === request.loadPercent);
  const meets = (needed: number, value?: string | null) =>
    Number.isFinite(needed) && needed > 0 && value ? needed <= Number(value) : null;
  return { certification: row.certification, rating, runtime,
    wattsMet: meets(request.watts,rating?.watts), vaMet: meets(request.va,rating?.va),
    minutesMetAtTestedLoad: meets(request.minutes, runtime?.minutes),
    combinedConfiguration: 'unknown' as const };
}
