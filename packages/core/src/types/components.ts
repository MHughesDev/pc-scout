/** A publisher's reference record. No listing, price or cross-source match. */
export type ReferenceSource = 'techapi' | 'techfuel';
export interface ComponentReference {
  source: ReferenceSource;
  group: string;
  id: string;
  name: string;
  maker?: string;
  base?: string;
  variant?: { source_dataset: string; source_row: number };
  release?: string;
  citations: string[];
  publisherVerified?: boolean;
  publisherCheckDate?: string;
  fields: Record<string, string | boolean | number | (string | number)[] | Record<string, number>>;
}

export interface ComponentPage {
  releases: Record<ReferenceSource, {
    credit: string; url: string; license: string; terms: string; commit: string; committed: string;
  }>;
  coverage: {
    source: ReferenceSource; group: string; rows: number; populated: number; cited: number;
    publisherVerified: number | null; cells: number;
    fields: { key: string; present: number }[];
    hardware: { key: string; label: string; from?: string; present: number }[];
  }[];
  categories: { category: string; label: string; fields: number; techapi: number; techfuel: number }[];
  items: ComponentReference[];
  total: number;
  offset: number;
}
