/** Only seller_scopes can establish the namespace. Never infer a merchant from
 * a URL or item title. Alias groups are private, caller-reviewed assertions. */
export type SellerReference = { provider: string; merchant: string | null };
export type SellerAliases = readonly (readonly SellerReference[])[];

function scope(provider: string, merchant: string | null) {
  return JSON.stringify([provider, merchant]);
}

export function resolveSellers(aliases: SellerAliases = []) {
  const identities = new Map<string, number>();
  for (const [index, group] of aliases.entries()) {
    if (group.length < 2) throw new Error('Incomplete seller alias group');
    for (const { provider, merchant } of group) {
      const key = scope(provider, merchant);
      if (!provider || merchant === '' || identities.has(key)) throw new Error('Invalid or overlapping seller aliases');
      identities.set(key, index);
    }
  }
  return (provider: string, marketplace: number | null, external: string) => {
    let merchant: string | null = null;
    if (marketplace === 1) {
      const encoded = /^([^:]+):[^:]+$/.exec(external)?.[1];
      if (!encoded) return null;
      try { merchant = decodeURIComponent(encoded); } catch { return null; }
      if (!merchant.trim()) return null;
    } else if (marketplace !== 0) return null;
    const key = scope(provider, merchant);
    // Mixed number/string keys cannot collide. Keep keys inside this module's
    // temporary sets and never put a resolver result into a public report.
    return { key: identities.get(key) ?? key, direct: marketplace === 0 };
  };
}
