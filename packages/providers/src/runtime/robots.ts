import { bucketFor, type TokenBucket } from './rate-limiter.js';
import { checkAccessPolicy } from './retail-policy.js';

export type RobotsPolicy = 'enforce' | 'ignore';
export const DEFAULT_UA = 'PCScoutBot/0.1 (+https://github.com/MHughesDev/pc-scout)';

/** Feed and retail requests use the same bounded, conservative rule parser.
 * Only feeds may proceed when the server explicitly reports no policy. */
export async function robotsAllows(
  url: string, policy: RobotsPolicy = 'enforce', signal?: AbortSignal,
  bucket?: TokenBucket, strict = false,
): Promise<boolean> {
  if (policy === 'ignore' && !strict) return true;
  const target = new URL(url);
  if (target.protocol !== 'https:' || target.port || target.username || target.password) return false;
  return checkAccessPolicy(target, bucket ?? bucketFor(target.host, 1, 1), DEFAULT_UA, strict, signal);
}
