export function timestamp(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)) return NaN;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value.replace(/(:\d\d)Z$/, '$1.000Z') ? time : NaN;
}

// Preview contract only. No authorization for network or inventory is implied.
export function mouserSlice(input: unknown, now: number) {
  const doc = input as Record<string, unknown>;
  if (!doc || !Number.isSafeInteger(now) || doc.version !== 1 || doc.source !== 'mouser-us' ||
      doc.rights !== 'comparison-and-history' || doc.region !== 'US' || doc.currency !== 'USD' ||
      typeof doc.revision !== 'string' || !/^[\w.-]{1,80}$/.test(doc.revision) ||
      !(timestamp(doc.until) > now) || !Array.isArray(doc.parts) || doc.parts.length > 50)
    throw Error('Expected an approved US distributor slice');
  const observed = timestamp(doc.observedAt);
  if (!(observed <= now)) throw Error('Invalid distributor clock');
  return { observed, revision: doc.revision, parts: doc.parts as unknown[] };
}
