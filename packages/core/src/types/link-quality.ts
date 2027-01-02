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
  synthetic: LinkTrial;
  field: LinkTrial | null;
  observed: LinkDecisions;
  versions: Record<string, LinkDecisions>;
}

export interface LabeledLinks {
  support: number;
  positives: number;
  negatives: number;
  withheld: number;
  falseJoins: number;
  falseSplits: number;
  missed: number;
  unsupportedJoins: number;
  abstentions: number;
  precision: number | null;
  recall: number | null;
}

export interface LinkTrial {
  revision: string;
  parser: number;
  suite: string;
  groups: { label: string; forward: LabeledLinks; reversed: LabeledLinks; disagreements: number }[];
}
