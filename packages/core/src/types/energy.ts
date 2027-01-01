/** A certification describes one model or family in one versioned EPA table. */
export interface EnergyPage {
  publications: {
    id: string; name: string; publisher: string; source: string; license: string;
    updated: string; responseDate: string; collected: string; dataSha256: string; metadataSha256: string;
    records: number; us: number; cells: number; columns: number;
  }[];
  codes: { distinct: number; shared: number; withCode: number; multiple: number; rejected: number };
  fields: { dataset: string; key: string; label: string; type: string; populated: number }[];
  total: number;
  offset: number;
  items: {
    dataset: string; row: Record<string, string>; valid: number; shared: number; rejected: number;
  }[];
}
