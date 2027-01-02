type StorageClass = {
  state: 'measured' | 'memory' | 'unconfigured' | 'limit' | 'unavailable';
  bytes: number | null;
  allocated: number | null;
  files: number | null;
  links: number | null;
  skipped: number | null;
};
type RetentionSample = Record<'modifiedMs' | 'bytes' | 'reusable' | 'products' | 'offers' | 'observations' |
  'decisions' | 'corrections', number>;

export interface StorageFootprintReport {
  sampledMs: number;
  available: number | null;
  classes: Record<'database' | 'wal' | 'shared' | 'archives' | 'publications' | 'backups', StorageClass>;
  series: { firstMs: number; days: (number | null)[] };
  retention: { operation: 'correction' | 'compaction' | 'removal'; before: RetentionSample; after: RetentionSample } | null;
}
