import { USLookup } from './USLookup.js';
import { UKLookup } from './UKLookup.js';
import { HardwareFilters } from './HardwareFilters.js';
import { SavedSearches } from './SavedSearches.js';
import { useState } from 'react';
import type { DraftQuery } from '../lib/query.js';
import { DEFAULT_DRAFT, SORTS, toSearchQuery } from '../lib/query.js';
import type { ConditionGroup, ListingType, SearchQuery, MemoryFormFactor, MemoryType, PartCategory, SortMode, SystemType } from '@pc-scout/core';
import { CONDITION_GROUPS, MEMORY_TYPES, MEMORY_FORM_FACTORS, PART_CATEGORY_GROUPS, PART_CATEGORY_LABELS, SYSTEM_TYPE_LABELS } from '@pc-scout/core';

function Section({ title, children, defaultOpen = true }: { title: string; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="facet-section">
      <button type="button" aria-expanded={open} className="facet-section-header" onClick={() => setOpen(!open)}>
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
    <>
    <SavedSearches draft={d} onLoad={setD} />
    <USLookup />
    <UKLookup />
    <form className="search-panel" onSubmit={submit}>
      <div className="mode-switch">
        <button type="button" className={d.mode === 'pc' ? 'active' : ''} onClick={() => set('mode', 'pc')}>PCs</button>
        <button type="button" className={d.mode === 'part' ? 'active' : ''} onClick={() => set('mode', 'part')}>Parts</button>
      </div>

      <input
        className="query-input" aria-label="Search products"
        placeholder={d.mode === 'pc' ? 'e.g. RTX 4070 gaming PC' : 'e.g. RTX 4070, DDR5 32GB...'}
        value={d.q}
        onChange={(e) => set('q', e.target.value)}
      />

      {d.mode === 'part' && (
        <Section title="Category">
          <select aria-label="Part category" value={d.category ?? ''} onChange={(e) => setD({
            ...d, category: (e.target.value || undefined) as PartCategory | undefined, attributeFilters: undefined,
            specMode: undefined, memoryTypes: [], memoryFormFactors: [], memoryTotalMinGB: undefined,
            memoryTotalMaxGB: undefined, moduleCount: undefined, memorySpeedMin: undefined, casMax: undefined,
          })}>
            <option value="">All categories</option>
            {PART_CATEGORY_GROUPS.map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.categories.map((c) => <option key={c} value={c}>{PART_CATEGORY_LABELS[c]}</option>)}
              </optgroup>
            ))}
          </select>
        </Section>
      )}

      <label className="field-row order-by">
        Rank by
        <select value={d.sort} onChange={(e) => set('sort', e.target.value as SortMode)}>
          {SORTS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <Section title="Price · USD">
        <div className="range-row">
          <input type="number" min="0" step=".01" aria-label="Minimum price" placeholder="Min $" value={d.priceMin ?? ''} onChange={(e) => set('priceMin', e.target.value ? Number(e.target.value) : undefined)} />
          <span>–</span>
          <input type="number" min={d.priceMin ?? 0} step=".01" aria-label="Maximum price" placeholder="Max $" value={d.priceMax ?? ''} onChange={(e) => set('priceMax', e.target.value ? Number(e.target.value) : undefined)} />
        </div>
        {d.sort === 'delivered_price_asc' ? <>
          <label className="field-row">Destination country
            <input required pattern="[A-Z]{2}" maxLength={2} placeholder="US" value={d.shipsTo??''}
              onChange={e=>set('shipsTo',e.target.value.toUpperCase())}/>
          </label>
          <small>Two-letter country code. Limits require a complete quote. Unranked results follow priced offers.
            Complete quotes are unavailable for saved alerts.</small>
        </> : <label className="checkbox-row">
          <input type="checkbox" checked={d.includeShippingInPrice}
            onChange={(e) => set('includeShippingInPrice', e.target.checked)} /> Apply limits to item + known shipping
        </label>}
      </Section>

      {d.mode === 'part' && d.category && (
        <Section title={'Specifications · ' + Object.keys(d.attributeFilters ?? {}).length}>
          <HardwareFilters key={d.category} category={d.category} filters={d.attributeFilters}
            onChange={value => set('attributeFilters', value)} />
          <label className="checkbox-row">
            <input type="checkbox" checked={d.specMode === 'strict'}
              onChange={e => set('specMode', e.target.checked ? 'strict' : undefined)} />
            Require structured category and specs
          </label>
        </Section>
      )}

      {d.mode === 'part' && d.category === 'memory' && (
        d.memoryTypes.length > 0 || d.memoryFormFactors.length > 0 ||
        [d.moduleCount, d.memoryTotalMinGB, d.memoryTotalMaxGB, d.memorySpeedMin, d.casMax].some(v => v !== undefined)
      ) && (
        <Section title="Saved memory limits">
          <label className="field-row">
            Memory type
            <select value={d.memoryTypes[0] ?? ''} onChange={(e) => set('memoryTypes', e.target.value ? [e.target.value as MemoryType] : [])}>
              <option value="">Any</option>
              {MEMORY_TYPES.map((v) => <option key={v}>{v}</option>)}
            </select>
          </label>
          <label className="field-row">
            Form factor
            <select value={d.memoryFormFactors[0] ?? ''} onChange={(e) => set('memoryFormFactors', e.target.value ? [e.target.value as MemoryFormFactor] : [])}>
              <option value="">Any</option>
              {MEMORY_FORM_FACTORS.map((v) => <option key={v}>{v}</option>)}
            </select>
          </label>
          {([
            ['moduleCount', 'Module count'], ['memoryTotalMinGB', 'Min kit size (GB)'],
            ['memoryTotalMaxGB', 'Max kit size (GB)'], ['memorySpeedMin', 'Min speed (MT/s)'], ['casMax', 'Max CAS latency'],
          ] as const).map(([key, label]) => (
            <label key={key} className="field-row">
              {label}
              <input type="number" min={key === 'memoryTotalMaxGB' ? d.memoryTotalMinGB ?? 1 : 1}
                value={d[key] ?? ''} onChange={(e) => set(key, e.target.value ? Number(e.target.value) : undefined)} />
            </label>
          ))}
        </Section>
      )}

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
        {d.mode === 'pc' && d.conditionGroups.includes('broken') && (
          <label className="checkbox-row">
            <input type="checkbox" checked={d.untestedOk} onChange={(e) => set('untestedOk', e.target.checked)} /> Include untested
          </label>
        )}
      </Section>

      {d.mode === 'pc' && (
        <Section title="System type" defaultOpen={false}>
          <div className="chip-row wrap">
            {(Object.keys(SYSTEM_TYPE_LABELS) as SystemType[]).map((t) => (
              <button type="button" key={t} className={`chip ${d.systemTypes.includes(t) ? 'chip-active' : ''}`}
                onClick={() => set('systemTypes', toggleInArray(d.systemTypes, t))}>
                {SYSTEM_TYPE_LABELS[t]}
              </button>
            ))}
          </div>
        </Section>
      )}

      {(d.mode === 'pc' || d.category === 'cpu') && <Section title="CPU" defaultOpen={false}>
        <div className="chip-row">
          {['Intel', 'AMD', 'Apple'].map((b) => (
            <button type="button" key={b} className={`chip ${d.cpuBrands.includes(b) ? 'chip-active' : ''}`}
              onClick={() => set('cpuBrands', toggleInArray(d.cpuBrands, b))}>{b}</button>
          ))}
        </div>
      </Section>}

      {(d.mode === 'pc' || d.category === 'gpu') && <Section title="GPU" defaultOpen={d.mode === 'part' && d.category === 'gpu'}>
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
      </Section>}

      {d.mode === 'pc' && (
        <Section title="Memory" defaultOpen={false}>
          <label className="field-row">
            Min RAM (GB)
            <input type="number" min={0} max={256} value={d.ramMinGB ?? ''} onChange={(e) => set('ramMinGB', e.target.value ? Number(e.target.value) : undefined)} />
          </label>
        </Section>
      )}

      {d.mode === 'pc' && (
        <Section title="Graphics and drives">
          {([
            ['requireDiscreteGpu', 'Discrete graphics card'],
            ['requireNVMe', 'NVMe drive'],
            ['requireHDD', 'Hard disk drive'],
          ] as const).map(([key, label]) => (
            <label className="checkbox-row" key={key}>
              <input type="checkbox" checked={d[key] ?? false}
                onChange={e => set(key, e.target.checked || undefined)} /> {label}
            </label>
          ))}
          <p className="hint">Require every selection. Listings missing those details are excluded.</p>
        </Section>
      )}

      <Section title="Listing">
        <label className="field-row">Sale format
          <select value={d.listingTypes[0] ?? ''} onChange={(e) => set('listingTypes', e.target.value ? [e.target.value as ListingType] : [])}>
            <option value="">Any</option>
            <option value="fixed">Fixed price</option>
            <option value="auction">Auction</option>
            <option value="best_offer">Best offer</option>
            <option value="classified">Classified</option>
          </select>
        </label>
        {d.listingTypes[0] === 'auction' && (
          <label className="field-row">Ends within (hours)
            <input type="number" min="1" value={d.endingWithinHours ?? ''}
              onChange={(e) => set('endingWithinHours', e.target.value ? Number(e.target.value) : undefined)} />
          </label>
        )}
        <label className="checkbox-row">
          <input type="checkbox" checked={d.excludeLots} onChange={(e) => set('excludeLots', e.target.checked)} /> Exclude bulk lots
        </label>
        {d.listingTypes[0] === 'auction' && <p className="hint">US BidProwl search is suspended pending access review. GSA Auctions requires an approved key and whole lots.</p>}
        {d.listingTypes[0] === 'auction' && <p className="hint">GSA covers whole lots with date-only deadlines. Include lots and leave the closing hours and pickup radius blank to search GSA.</p>}
        <label className="checkbox-row">
          <input type="checkbox" checked={d.localPickupOnly} onChange={(e) => set('localPickupOnly', e.target.checked)} /> Local pickup only
        </label>
      </Section>

      <Section title="Nearby pickup" defaultOpen={false}>
        <label className="field-row">Market
          <select value={d.pickupCountry ?? ''} onChange={e => set('pickupCountry', e.target.value)}>
            <option value="">No radius filter</option>
            {['US','CA','GB','AU','AT','BE','CH','DE','ES','FR','HK','IE','IT','NL','PL','SG'].map(code =>
              <option key={code} value={code}>{code}</option>)}
          </select>
        </label>
        {d.pickupCountry && <>
          <label className="field-row">Postal code
            <input type="text" required maxLength={12} pattern="[A-Za-z0-9][A-Za-z0-9 \-]{0,11}"
              value={d.postalCode ?? ''} onChange={e => set('postalCode', e.target.value)} />
          </label>
          <label className="field-row">Radius (km)
            <input type="number" min={1} max={40000} required value={d.radiusKm ?? ''}
              onChange={e => set('radiusKm', e.target.value ? Number(e.target.value) : undefined)} />
          </label>
          <p className="hint">Sends the postal code to the selected eBay market. Results need a reported pickup distance. Some markets may have no coverage.</p>
        </>}
      </Section>

      <button type="submit" className="search-submit" disabled={running}>
        {running ? 'Searching…' : 'Search'}
      </button>
    </form>
    </>
  );
}
