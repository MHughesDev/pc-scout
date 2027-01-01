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
