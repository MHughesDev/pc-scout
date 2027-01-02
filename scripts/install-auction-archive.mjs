import { mkdir, open, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { compareEditions, serialize } from './auction-archive.mjs';
import { digest, reviewEditions } from './auction-revisions.mjs';

async function current(destination) {
  const existing = (await readFile(destination, 'utf8')).replaceAll('\r\n', '\n');
  const archive = JSON.parse(existing);
  if (serialize(archive) !== existing) throw new Error('Unexpected archive serialization');
  return archive;
}

// Take a single writer lock before checking the current edition. Always recheck
// under the lock, including after a human reviewed a candidate on a different day.
async function replace(destination, archive, validate) {
  const stage = new URL('./gsa-archive.pending', destination);
  await writeFile(stage, '', { flag: 'wx' });
  let promoted = false;
  try {
    const previous = await current(destination);
    const delta = compareEditions(previous, archive);
    validate(previous, delta);
    if (!delta.replay) {
      await writeFile(stage, serialize(archive), { flush: true });
      await rename(stage, destination);
      promoted = true;
    }
    return delta;
  } finally {
    if (!promoted) await unlink(stage);
  }
}

export async function installEdition(destination, archive, mode) {
  if (mode === '--write') {
    return replace(destination, archive, (_previous, delta) => {
      if (!delta.replay && !delta.canReplace) throw new Error('Review non-cumulative auction release: ' + JSON.stringify(delta));
    });
  }
  if (mode !== '--check' && mode !== '--preview') throw new Error('Unknown auction mode');
  const review = reviewEditions(await current(destination), archive);
  if (mode === '--check' && !review.summary.replay) throw new Error('The bundled snapshot differs from this revision');
  return mode === '--preview' ? { ...review.summary, review } : review.summary;
}

const byteLimit = 24_000_000;
const keyPattern = /^[0-9a-f]{64}$/;

function reviewPath(folder, ticket) {
  if (!keyPattern.test(ticket)) throw new Error('Expected a reviewed SHA-256 ticket');
  return new URL(ticket + '.json', folder);
}

// Save only the selected public derivatives. Never retain the full CSV, ignored
// columns or operator identifiers. The digest covers both sides and the source.
export async function stageEdition(destination, folder, candidate, csvSha256) {
  if (!keyPattern.test(csvSha256)) throw new Error('Invalid publisher file digest');
  const previous = await current(destination);
  const review = reviewEditions(previous, candidate);
  if (review.summary.replay) return { ticket: null, csvSha256, review };
  const body = JSON.stringify({ format: 1, csvSha256, previous, candidate }) + '\n';
  if (Buffer.byteLength(body) > byteLimit) throw new Error('Review too large');
  const ticket = digest(body);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  try {
    await writeFile(reviewPath(folder, ticket), body, { flag: 'wx', flush: true, mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  // Verify durable bytes on a fresh read, including idempotent staging.
  return inspectEdition(folder, ticket);
}

async function readReview(folder, ticket) {
  const file = await open(reviewPath(folder, ticket), 'r');
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > byteLimit) throw new Error('Invalid review size');
    const body = await file.readFile();
    if (digest(body) !== ticket) throw new Error('Changed auction review');
    const record = JSON.parse(body.toString('utf8'));
    if (record.format !== 1 || !keyPattern.test(record.csvSha256)) throw new Error('Invalid auction review');
    return record;
  } finally {
    await file.close();
  }
}

export async function inspectEdition(folder, ticket) {
  const { previous, candidate, csvSha256 } = await readReview(folder, ticket);
  return { ticket, csvSha256, review: reviewEditions(previous, candidate) };
}

export async function approveEdition(destination, folder, ticket) {
  const { previous, candidate } = await readReview(folder, ticket);
  const review = reviewEditions(previous, candidate);
  if (review.blockers.length) throw new Error('Blocked auction release: ' + review.blockers.join(', '));
  return replace(destination, candidate, (existing, delta) => {
    if (!delta.replay && serialize(existing) !== serialize(previous)) throw new Error('Review base changed');
  });
}

// Rollback has no operator-supplied path or replacement payload. Only this ticket's
// exact candidate may be exchanged for its verified predecessor. Never skip releases.
export async function rollbackEdition(destination, folder, ticket) {
  const { previous, candidate } = await readReview(folder, ticket);
  const { blockers } = reviewEditions(previous, candidate);
  if (blockers.length) throw new Error('Invalid auction rollback origin');
  return replace(destination, previous, (existing, delta) => {
    if (!delta.replay && serialize(existing) !== serialize(candidate)) throw new Error('Rollback base changed');
  });
}
