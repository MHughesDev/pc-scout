// Review only. A SHA-looking filename is never sufficient evidence of
// ownership. Every object must belong to a separately reviewed release.
import { createHash } from 'node:crypto';
import { linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { authority } from './archive-guard.js';
import { enrollInventory, publish, publishPaged, recover } from './archive.js';
import { openDatabase } from './database.js';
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

function move(source: string, destination: string, name: string) {
  // An existing destination cannot be replaced. A crash between these two
  // calls leaves an extra link, which blocks any subsequent preview.
  linkSync(join(source, name), join(destination, name));
  unlinkSync(join(source, name));
}

interface Rehearsal {
  authorizeSyntheticApply: true;
  fault?: 'interrupt' | 'stale' | 'changed';
}

/** This is the only mutation exercise. It deliberately accepts no filesystem
 * paths and generates all inputs, including its own new deletion authority. */
export function rehearseQuarantine(options: Rehearsal) {
  requireEvidence(options.authorizeSyntheticApply === true);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'pc-retention-')));
  const prior = process.env.PC_SCOUT_ARCHIVE_WITNESS;
  try {
    delete process.env.PC_SCOUT_ARCHIVE_WITNESS;
    const db = join(root, 'db'), store = join(root, 'store'), quarantine = join(root, 'quarantine');
    openDatabase(db).close();
    process.env.PC_SCOUT_ARCHIVE_WITNESS = join(root, 'witness');
    enrollInventory(db);
    for (const path of [store, quarantine, join(root,'market/data'), join(root,'energy/data')]) {
      mkdirSync(path, { recursive: true, mode: 0o700 });
    }
    const file = 'market/data/2026-W51.json';
    writeFileSync(join(root, 'energy/data/manifest.json'), 'shared');
    writeFileSync(join(root, file), 'hold');
    const held = publish(db, store, undefined, root);
    writeFileSync(join(root, file), 'old');
    const retired = publishPaged(db, store, undefined, root);
    writeFileSync(join(root, file), 'new');
    const active = publishPaged(db, store, undefined, root);
    const now = Date.now();
    const policy: RetentionReview = {
      dedicated: true, writersStopped: true, holdsReviewed: true, reviewedAt: now, graceMs: 1000,
      approved: active.id, held: [held.id], retired: [{ id: retired.id, retiredAt: now }],
    };
    const preview = retentionPreview(store, policy, now + 1001);
    if (options.fault === 'changed') publish(db, store, undefined, root);
    const at = options.fault === 'stale' ? now + maxReviewAge : now + 1002;
    const moved: string[] = [];
    let quarantinedBytes = 0, reversedBytes = 0;
    const reverse = () => {
      for (const name of moved.reverse()) {
        reversedBytes += lstatSync(join(quarantine, name)).size;
        move(quarantine, store, name);
      }
    };
    function verify(name: string) {
      const dest = join(root, name);
      const restored = recover(store, dest);
      requireEvidence(isDeepStrictEqual(restored.inventory, active.inventory) &&
        readFileSync(join(dest, 'published', file), 'utf8') === 'new');
    }
    try {
      authority((_, state) => {
        requireEvidence(state.latest === policy.approved);
        const plan = reviewStore(store, policy, at);
        requireEvidence(plan.summary.receipt === preview.receipt);
        for (const name of plan.candidates) {
          quarantinedBytes += lstatSync(join(store, name)).size;
          move(store, quarantine, name);
          moved.push(name);
          if (options.fault === 'interrupt') break;
        }
      });
      verify('after-move');
    } finally { reverse(); }
    verify('after-reversal');
    const after = retentionPreview(store, policy, at);
    requireEvidence(after.candidateBytes === preview.candidateBytes && after.heldBytes === preview.heldBytes &&
      quarantinedBytes === reversedBytes && !readdirSync(quarantine).length);
    return { ...preview, quarantinedBytes, reversedBytes, recovered: true, interrupted: options.fault === 'interrupt' };
  } finally {
    if (prior === undefined) delete process.env.PC_SCOUT_ARCHIVE_WITNESS;
    else process.env.PC_SCOUT_ARCHIVE_WITNESS = prior;
    rmSync(root, { recursive: true, force: true });
  }
}
