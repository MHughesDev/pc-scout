export interface LinkDecisions {
  listings: number;
  linked: number;
  automatic: number;
  manual: number;
  dismissed: number;
  ambiguous: number;
  vetoed: number;
  unmatched: number;
  unresolved: number;
  fields: { low: number; medium: number; high: number };
}

export interface LinkQuality {
  observed: LinkDecisions;
  versions: Record<string, LinkDecisions>;
}
