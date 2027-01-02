import React, { useState } from 'react';
import { assessListingCompatibility, compatibilityTargets, hardwareFacets, PART_CATEGORY_LABELS } from '@pc-scout/core';
import type { CompatibilityField, CompatibilityReport, Listing, PartCategory } from '@pc-scout/core';

export interface Installation {
  category: PartCategory;
  fields: CompatibilityField[];
}

/** Host evidence stays in memory in this browser. It is never a provider query. */
export function FitPanel({ categories, installation, update }: {
  categories: PartCategory[]; installation?: Installation; update: (next?: Installation) => void;
}) {
  const [selected, choose] = useState<PartCategory>();
  const category = selected && categories.includes(selected) ? selected : categories[0];
  if (!category) return null;
  const targets = compatibilityTargets(category);
  const applied = installation?.category === category ? installation.fields : [];
  const values = new Map(applied.map(row => [row.field, row.value]));
  return <details className="fit-panel">
    <summary>Check compatibility {applied.length > 0 && '· ' + applied.length + ' installation facts'}</summary>
    <p>Choose one installation. Enter known limits and leave anything uncertain blank. These checks stay in this tab.</p>
    <label>Compare against{' '}
      <select value={category} onChange={e => choose(e.target.value as PartCategory)}>
        {categories.map(c => <option key={c} value={c}>{PART_CATEGORY_LABELS[c]}</option>)}
      </select>
    </label>
    <form key={category} onSubmit={e => {
      e.preventDefault();
      const data = new FormData(e.currentTarget);
      const fields: CompatibilityField[] = [];
      const verifiedMs = Date.now();
      for (const target of targets) {
        const raw = String(data.get(target.field) ?? '').trim();
        if (!raw) continue;
        const value = target.kind === 'boolean' ? raw === 'true' : target.kind === 'number' ? Number(raw) : raw;
        fields.push({ field: target.field, value, source: 'user', license: 'user-supplied', verifiedMs, confidence: 1 });
      }
      update(fields.length ? { category, fields } : undefined);
    }}>
      <div className="fit-fields">{targets.map(t => {
        const options = t.kind === 'boolean' ? ['true', 'false'] : t.options;
        const previous = String(values.get(t.field) ?? '');
        return <label key={t.field}>
          {t.label}{t.unit && ' (' + t.unit + ')'}
          {options ? <select name={t.field} defaultValue={previous}>
            <option value="">Unknown</option>
            {options.map(opt => <option key={opt} value={opt}>{opt === 'true' ? 'Yes' : opt === 'false' ? 'No' : opt}</option>)}
          </select> : <input name={t.field} defaultValue={previous} type={t.kind} min={t.count && !t.zero ? 1 : 0} step={t.count ? 1 : "any"}
            maxLength={96} placeholder="Unknown" />}
        </label>;
      })}</div>
      <button type="submit" className="chip chip-active">Check results</button>{' '}
      <button type="button" className="chip" onClick={e => {
        const form = e.currentTarget.form!;
        for (const element of form.elements) {
          if (element instanceof HTMLInputElement || element instanceof HTMLSelectElement) element.value = '';
        }
        update(undefined);
      }}>Clear installation</button>
    </form>
  </details>;
}

export function Report({ report }: { report: CompatibilityReport }) {
  return <div>
    <p>Checks cover the selected installation only. Confirm seller claims against the manufacturer’s documentation.</p>
    {report.checks.map(check => <div className="evidence-item" key={check.id}>
      <strong>{check.label} · <span className={check.status}>{check.status}</span></strong>
      <div>{check.reason}</div>
      {check.fields.filter(field => !check.evidence.some(e => e.field === field)).map(field =>
        <small key={field}>Missing · {field}</small>)}
      {check.evidence.map((row, i) => <small key={i}>
        {row.review && <>Selected #{row.review.decision} · {row.review.edition} · {row.review.section} · {row.review.qualifier} </>}
        {row.conflict && <>Conflicting · </>}
        {row.field} = {String(row.value)} {row.review?.unit} · {row.source === 'user' ? 'Your input' : row.source} · {Number.isFinite(new Date(row.verifiedMs).getTime()) ? new Date(row.verifiedMs).toISOString().slice(0, 10) : 'Time unknown'}
      </small>)}
    </div>)}
  </div>;
}

export function HardwareEvidence({ listing, installation }: { listing: Listing; installation?: Installation }) {
  const [open, setOpen] = useState(false);
  const specs = listing.specs;
  if (specs.kind !== 'part' || !specs.category) return null;
  const fields = hardwareFacets(specs.category);
  const known = fields.filter(f => specs.attributes?.[f.key] !== undefined);
  const report = installation?.category === specs.category
    ? assessListingCompatibility(listing, installation.fields) : undefined;
  return <details className="hardware-evidence" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>Specs · {known.length}/{fields.length} known
      {report && <span className={report.status}> · Fit {report.status}</span>}
    </summary>
    {open && <>
      {report && <Report report={report} />}
      {specs.category === 'memory' && <p>
        Per unit · {specs.attributes?.['memory.modules'] ?? '?'} × {specs.attributes?.['memory.moduleGB'] ?? '?'} GB.
        {' '}Advertised sale · {specs.attributes?.['memory.saleUnits'] ?? '?'} × {specs.attributes?.['memory.saleUnit'] ?? 'unknown unit'}.
        {' '}Stock does not establish the number included.
      </p>}
      <p>{PART_CATEGORY_LABELS[specs.category]} · {listing.provenance?.category?.source ?? 'Unknown source'} · {specs.attributeVersion ?? 'Unversioned'}</p>
      {known.map(f => {
        const prov = listing.provenance?.[f.key];
        const value = specs.attributes?.[f.key];
        return <div className="evidence-item" key={f.key}>
          <strong>{f.label}</strong> · {typeof value === 'boolean' ? value ? 'Yes' : 'No' : value} {f.unit}
          <small>{prov ? prov.source + ' · extraction confidence ' + Math.round(prov.confidence * 100) + '%' : 'Unknown source'}</small>
        </div>;
      })}
      {fields.length > known.length && <details>
        <summary>{fields.length - known.length} unresolved fields</summary>
        {fields.filter(f => specs.attributes?.[f.key] === undefined).map(f => (
          <div key={f.key}>{f.label} · {specs.attributeConflicts?.includes(f.key) ? 'Conflicting' : 'Unknown'}</div>
        ))}
      </details>}
    </>}
  </details>;
}
