import { useState } from 'react';
import { hardwareFacets } from '@pc-scout/core';
import type { AttributeFilter, AttributeFilters, FacetField, NumericBounds, PartCategory } from '@pc-scout/core';
import './hardware.css';

function Control({ field, value, set }: {
  field: FacetField; value?: AttributeFilter; set: (next?: AttributeFilter) => void;
}) {
  if (value === null) return <span className="hardware-hint">Only unresolved values</span>;
  if (field.type === 'range') {
    const bounds: NumericBounds = typeof value === 'number' ? { min: value, max: value }
      : typeof value === 'object' ? value : {};
    return <div className="range-row">{(['min', 'max'] as const).map(side => (
      <input key={side} type="number" aria-label={field.label + ' ' + side}
        placeholder={side === 'min' ? 'Min' : 'Max'} step={field.step ?? 'any'}
        min={side === 'max' ? bounds.min ?? field.min ?? 0 : field.min ?? 0}
        max={field.max} value={bounds[side] ?? ''} onChange={event => {
          const updated = { ...bounds };
          if (!event.target.value) delete updated[side];
          else updated[side] = Number(event.target.value);
          set(Object.keys(updated).length ? updated : undefined);
        }} />
    ))}</div>;
  }
  if (field.options) return <select aria-label={field.label} value={String(value ?? '')} onChange={e => {
    const v = e.target.value;
    set(!v ? undefined : field.attributeKind === 'boolean' ? v === 'true' : v);
  }}>
    <option value="">Any</option>
    {field.options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
  </select>;
  return <input aria-label={field.label} type="text" value={String(value ?? '')} maxLength={96}
    placeholder="Exact value" onChange={e => set(e.target.value || undefined)} />;
}

export function HardwareFilters({ category, filters, onChange }: {
  category: PartCategory; filters?: AttributeFilters; onChange: (filters?: AttributeFilters) => void;
}) {
  const [term, search] = useState('');
  const [all, showAll] = useState(false);
  const fields = hardwareFacets(category).sort((a, b) => Number(a.key.startsWith('product.')) - Number(b.key.startsWith('product.')));
  const selected: Record<string, AttributeFilter | undefined> = filters ?? {};
  const active = Object.keys(selected).length;
  const match = term.trim().toLowerCase();
  const visible = fields.filter((f, i) => selected[f.key] !== undefined ||
    (match ? (f.label + ' ' + f.key + ' ' + (f.unit ?? '')).toLowerCase().includes(match)
      : all || i < 4));
  return <div className="hardware-filters">
    <input type="search" aria-label="Find a specification" placeholder={'Find among ' + fields.length + ' filters'}
      value={term} onChange={e => search(e.target.value)} onKeyDown={e => {
        if (e.key === 'Enter') e.preventDefault();
      }} />
    {visible.map(f => {
      const value = selected[f.key];
      const set = (next?: AttributeFilter) => {
        const result = { ...selected };
        if (next === undefined) delete result[f.key];
        else result[f.key] = next;
        onChange(Object.keys(result).length ? result : undefined);
      };
      return <div className="hardware-field" key={f.key}>
        <div className="hardware-label">
          <span>{f.label}{f.unit && ' (' + f.unit + ')'}</span>
          <button type="button" aria-pressed={value === null} aria-label={f.label + ' unknown only'}
            onClick={() => set(value === null ? undefined : null)}>Unknown</button>
        </div>
        <Control field={f} value={value} set={set} />
      </div>;
    })}
    {!visible.length && <small>No matching specifications</small>}
    <div className="hardware-label">
      <button type="button" onClick={() => { showAll(!all || !!term); search(''); }}>
        {all && !term ? 'Show fewer' : 'Show all ' + fields.length}
      </button>
      {active > 0 && <button type="button" onClick={() => onChange(undefined)}>Clear {active} filters</button>}
    </div>
    <small>Use equal limits for an exact number. Unknown finds missing or conflicting evidence.</small>
  </div>;
}
