// Review only. A SHA-looking filename is never sufficient evidence of
// ownership. Every object must belong to a separately reviewed release.
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { approvedRelease, historicalReferences, inspectBlocks } from './archive-audit.js';

export interface RetentionReview {
  dedicated: true;
  writersStopped: true;
  holdsReviewed: true;
  approved: string;
  reviewedAt: number;
  graceMs: number;
  held: string[];
  retired: { id: string; retiredAt: number }[];
}

const maxReviewAge = 300_000;
function requireEvidence(ok: unknown): asserts ok {
  if (!ok) throw Error('Retention held pending current ownership, integrity and retention evidence');
}

function privateStore(store: string) {
  const folder = lstatSync(store, { bigint: true });
  requireEvidence(process.getuid && folder.isDirectory() && folder.uid === BigInt(process.getuid()) &&
    !(folder.mode & 0o077n) && realpathSync(store) === store);
  return [folder.dev, folder.ino, folder.ctimeNs].map(String);
}

function reviewStore(store: string, review: RetentionReview, now: number) {
  const start = privateStore(store);
  requireEvidence(review.dedicated === true && review.writersStopped === true && review.holdsReviewed === true &&
    Number.isSafeInteger(review.graceMs) && review.graceMs > 0 && Number.isSafeInteger(now) &&
    Number.isSafeInteger(review.reviewedAt) && now >= review.reviewedAt && now - review.reviewedAt < maxReviewAge &&
    Array.isArray(review.held) && Array.isArray(review.retired) && review.held.length + review.retired.length <= 100);
  const release = approvedRelease(store);
  requireEvidence(release.state.latest === review.approved && review.reviewedAt >= release.manifest.created);
  const { report, reached } = inspectBlocks(store, release);
  requireEvidence(!report.missingBlocks && !report.invalidBlocks && !report.lengthFailures &&
    !report.incomplete.files && !report.unknown.files);
  const seen = new Set([review.approved]);
  const held = new Set<string>(), deferred = new Set<string>(), retired = new Set<string>();
  function include(id: string, objects: Set<string>) {
    requireEvidence(!seen.has(id));
    seen.add(id);
    for (const name of historicalReferences(store, id, release)) objects.add(name);
  }
  for (const id of review.held) include(id, held);
  for (const { id, retiredAt } of review.retired) {
    requireEvidence(Number.isSafeInteger(retiredAt) && retiredAt > 0 && retiredAt <= review.reviewedAt);
    // For shared content the latest retirement date wins. Active and held
    // references always take precedence, even after the grace period.
    include(id, now - retiredAt >= review.graceMs ? retired : deferred);
  }

  const receipt = createHash('sha256').update(JSON.stringify([review, start, String(release.state.changed)]));
  const candidates: string[] = [];
  let activeBytes = 0, heldBytes = 0, deferredBytes = 0, candidateBytes = 0;
  const names = readdirSync(store).sort();
  for (const name of names) {
    const st = lstatSync(join(store, name), { bigint: true });
    requireEvidence(st.isFile() && st.nlink === 1n && st.uid === BigInt(process.getuid!()) &&
      !(st.mode & 0o077n) && /^[0-9a-f]{64}\.gz$/.test(name));
    const size = Number(st.size);
    if (reached.has(name)) activeBytes += size;
    else if (held.has(name)) heldBytes += size;
    else if (deferred.has(name)) deferredBytes += size;
    else {
      requireEvidence(retired.has(name));
      candidates.push(name);
      candidateBytes += size;
    }
    receipt.update(JSON.stringify([name, String(st.dev), String(st.ino), String(st.ctimeNs), size]));
  }
  requireEvidence(names.length === new Set([...reached, ...held, ...deferred, ...retired]).size);
  requireEvidence(isDeepStrictEqual(start, privateStore(store)) &&
    isDeepStrictEqual(release.state, approvedRelease(store).state));
  const summary = { activeBytes, heldBytes, deferredBytes, candidateBytes, candidates: candidates.length,
    receipt: receipt.update(JSON.stringify(candidates)).digest('hex'), expires: review.reviewedAt + maxReviewAge };
  return { candidates, summary };
}

/** Aggregate preview for offline review. No public operation moves real files. */
export function retentionPreview(store: string, review: RetentionReview, now = Date.now()) {
  return reviewStore(store, review, now).summary;
}
