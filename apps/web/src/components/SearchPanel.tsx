import { useState } from 'react';
import type { Condition, ConditionGroup, PartCategory, SearchQuery, SystemType } from '@pc-scout/core';
import { CONDITION_GROUPS, PART_CATEGORY_GROUPS, SYSTEM_TYPE_LABELS } from '@pc-scout/core';

export interface DraftQuery {
  mode: 'pc' | 'part';
  q: string;
  category?: PartCategory;
  priceMin?: number;
  priceMax?: number;
  conditionGroups: ConditionGroup[];
  systemTypes: SystemType[];
  cpuBrands: string[];
  gpuBrands: string[];
  vramMinGB?: number;
  ramMinGB?: number;
  gpuTierMin?: number;
  untestedOk: boolean;
  excludeLots: boolean;
  localPickupOnly: boolean;
}

export const DEFAULT_DRAFT: DraftQuery = {
  mode: 'pc', q: '', conditionGroups: ['new', 'refurbished', 'used', 'broken'],
  systemTypes: [], cpuBrands: [], gpuBrands: [], untestedOk: true, excludeLots: true, localPickupOnly: false,
};

function toSearchQuery(d: DraftQuery): Partial<SearchQuery> {
  const common = {
    q: d.q || undefined,
    priceMin: d.priceMin, priceMax: d.priceMax,
    conditionGroups: d.conditionGroups,
    excludeLots: d.excludeLots,
    localPickupOnly: d.localPickupOnly || undefined,
    limit: 300,
    budgetMs: 20_000,
  };
  if (d.mode === 'pc') {
    return {
      ...common, mode: 'pc',
      systemTypes: d.systemTypes.length ? d.systemTypes : undefined,
      cpuBrands: d.cpuBrands.length ? d.cpuBrands : undefined,
      gpuBrands: d.gpuBrands.length ? d.gpuBrands : undefined,
      vramMinGB: d.vramMinGB, ramMinGB: d.ramMinGB, gpuTierMin: d.gpuTierMin,
      untestedOk: d.untestedOk,
    } as Partial<SearchQuery>;
  }
  return {
    ...common, mode: 'part', category: d.category,
    gpuBrands: d.gpuBrands.length ? d.gpuBrands : undefined,
    vramMinGB: d.vramMinGB, gpuTierMin: d.gpuTierMin,
  } as Partial<SearchQuery>;
}

function Section({ title, children, defaultOpen = true }: { title: string; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="facet-section">
      <button type="button" className="facet-section-header" onClick={() => setOpen(!open)}>
        <span>{title}</span><span className="chev">{open ? '−' : '+'}</span>
      </button>
      {open && <div className="facet-section-body">{children}</div>}
    </div>
  );
}

function toggleInArray<T>(arr: T[], value: T): T[] {
  return arr.includes(value) ? arr.filter((v) => v !== value) : [...arr, value];
}

export function SearchPanel({ onSearch, running }: { onSearch: (q: Partial<SearchQuery>) => void; running: boolean }) {
  const [d, setD] = useState<DraftQuery>(DEFAULT_DRAFT);
  const set = <K extends keyof DraftQuery>(key: K, value: DraftQuery[K]) => setD((prev) => ({ ...prev, [key]: value }));

  const submit = (e: React.FormEvent) => { e.preventDefault(); onSearch(toSearchQuery(d)); };

  return (
    <form className="search-panel" onSubmit={submit}>
      <div className="mode-switch">
        <button type="button" className={d.mode === 'pc' ? 'active' : ''} onClick={() => set('mode', 'pc')}>PCs</button>
        <button type="button" className={d.mode === 'part' ? 'active' : ''} onClick={() => set('mode', 'part')}>Parts</button>
      </div>

      <input
        className="query-input"
        placeholder={d.mode === 'pc' ? 'e.g. RTX 4070 gaming PC' : 'e.g. RTX 4070, DDR5 32GB...'}
        value={d.q}
        onChange={(e) => set('q', e.target.value)}
      />

      {d.mode === 'part' && (
        <Section title="Category">
          <select value={d.category ?? ''} onChange={(e) => set('category', (e.target.value || undefined) as PartCategory)}>
            <option value="">All categories</option>
            {PART_CATEGORY_GROUPS.map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.categories.map((c) => <option key={c} value={c}>{c.replace(/_/g, ' ')}</option>)}
              </optgroup>
            ))}
          </select>
        </Section>
      )}

      <Section title="Price">
        <div className="range-row">
          <input type="number" placeholder="Min $" value={d.priceMin ?? ''} onChange={(e) => set('priceMin', e.target.value ? Number(e.target.value) : undefined)} />
          <span>–</span>
          <input type="number" placeholder="Max $" value={d.priceMax ?? ''} onChange={(e) => set('priceMax', e.target.value ? Number(e.target.value) : undefined)} />
        </div>
      </Section>

      <Section title="Condition">
        <div className="chip-row">
          {Object.keys(CONDITION_GROUPS).map((g) => (
            <button
              type="button" key={g}
              className={`chip ${d.conditionGroups.includes(g as ConditionGroup) ? 'chip-active' : ''}`}
              onClick={() => set('conditionGroups', toggleInArray(d.conditionGroups, g as ConditionGroup))}
            >
              {g === 'broken' ? 'Broken / for parts' : g[0]!.toUpperCase() + g.slice(1)}
            </button>
          ))}
        </div>
        {d.conditionGroups.includes('broken') && (
          <label className="checkbox-row">
            <input type="checkbox" checked={d.untestedOk} onChange={(e) => set('untestedOk', e.target.checked)} /> Include untested
          </label>
        )}
      </Section>

      {d.mode === 'pc' && (
        <Section title="System type" defaultOpen={false}>
          <div className="chip-row wrap">
            {(Object.keys(SYSTEM_TYPE_LABELS) as SystemType[]).slice(0, 10).map((t) => (
              <button type="button" key={t} className={`chip ${d.systemTypes.includes(t) ? 'chip-active' : ''}`}
                onClick={() => set('systemTypes', toggleInArray(d.systemTypes, t))}>
                {SYSTEM_TYPE_LABELS[t]}
              </button>
            ))}
          </div>
        </Section>
      )}

      <Section title="CPU" defaultOpen={false}>
        <div className="chip-row">
          {['Intel', 'AMD', 'Apple'].map((b) => (
            <button type="button" key={b} className={`chip ${d.cpuBrands.includes(b) ? 'chip-active' : ''}`}
              onClick={() => set('cpuBrands', toggleInArray(d.cpuBrands, b))}>{b}</button>
          ))}
        </div>
      </Section>

      <Section title="GPU" defaultOpen={d.mode === 'part' && d.category === 'gpu'}>
        <div className="chip-row">
          {['NVIDIA', 'AMD', 'Intel'].map((b) => (
            <button type="button" key={b} className={`chip ${d.gpuBrands.includes(b) ? 'chip-active' : ''}`}
              onClick={() => set('gpuBrands', toggleInArray(d.gpuBrands, b))}>{b}</button>
          ))}
        </div>
        <label className="field-row">
          Min VRAM (GB)
          <input type="number" min={0} max={48} value={d.vramMinGB ?? ''} onChange={(e) => set('vramMinGB', e.target.value ? Number(e.target.value) : undefined)} />
        </label>
        <label className="field-row">
          Min GPU tier <span className="hint">("3060+" ≈ 28)</span>
          <input type="number" min={0} max={100} value={d.gpuTierMin ?? ''} onChange={(e) => set('gpuTierMin', e.target.value ? Number(e.target.value) : undefined)} />
        </label>
      </Section>

      {d.mode === 'pc' && (
        <Section title="Memory" defaultOpen={false}>
          <label className="field-row">
            Min RAM (GB)
            <input type="number" min={0} max={256} value={d.ramMinGB ?? ''} onChange={(e) => set('ramMinGB', e.target.value ? Number(e.target.value) : undefined)} />
          </label>
        </Section>
      )}

      <Section title="Listing" defaultOpen={false}>
        <label className="checkbox-row">
          <input type="checkbox" checked={d.excludeLots} onChange={(e) => set('excludeLots', e.target.checked)} /> Exclude bulk lots
        </label>
        <label className="checkbox-row">
          <input type="checkbox" checked={d.localPickupOnly} onChange={(e) => set('localPickupOnly', e.target.checked)} /> Local pickup only
        </label>
      </Section>

      <button type="submit" className="search-submit" disabled={running}>
        {running ? 'Searching…' : 'Search'}
      </button>
    </form>
  );
}
