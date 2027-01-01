export interface DisplayVariant {
  input: 'digital' | 'analog';
  maker: string;
  resolution: string | null;
  inches: number | null;
  samples: number;
  dated: number;
  earliest: number | null;
  latest: number | null;
}

export interface DisplayModel {
  code: string;
  variants: DisplayVariant[];
  samples: number;
  disputed: boolean;
  makerConflict: boolean;
}

export interface DisplayPage {
  coverage: {
    raw: number;
    codes: number;
    groups: number;
    evidence: number;
    disputed: number;
    bothInputs: number;
    differentMakers: number;
    differentInches: number;
    differentResolutions: number;
    resolution: number;
    diagonal: number;
    dated: number;
    truncatedMakers: number;
    losses: { invalidCode: number; invalidInches: number; invalidYear: number; invalidResolution: number };
  };
  sources: { input: string; url: string; sha256: string; rows: number; retrievedAt: string }[];
  project: string;
  credit: string;
  license: string;
  committed: string;
  total: number;
  offset: number;
  items: DisplayModel[];
}
