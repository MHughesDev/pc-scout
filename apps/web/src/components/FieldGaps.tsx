import { useEffect, useState } from 'react';
import { hardwareFields, type PartCategory } from '@pc-scout/core';
import { readInventory } from '../lib/inventory.js';
import { num, rate } from '../lib/data-health.js';

type Counts = {
  slots: number; eligible: number; unknown: number; inapplicable: number;
  present: number; rawPresent: number; conflicting: number;
};
type Field = Counts & {
  key: string; missing: number; conditionalOn: string | null;
  supply: { measured: number; supplied: number; extracted: number; stored: number };
  byOrigin: Record<string, Counts>;
};
type Report = Counts & { policy: string; listings: number; fields: Field[]; asOfMs: number };
type Filter = { category: string; provider?: string; token?: string; expected: number };

function nextStep(field: Field) {
  const { measured, supplied, extracted, stored } = field.supply;
  if (field.conflicting) return 'Review contradictory or disputed values before using this field.';
  if (extracted > stored) return 'Compare extracted fields with retained evidence and applicability rules.';
  if (supplied > extracted) return 'Check units, placeholders and alias mapping in structured inputs.';
  if (field.unknown) return 'Collect the controlling field to resolve applicability.';
  if (field.missing && measured < field.slots) return 'Compare a newer measured observation before attributing missing data to the source.';
  if (field.missing) return 'Check whether this source supplies the field under a recognized name.';
  return field.eligible ? 'No known applicable gaps.' : 'No confirmed applicable listings.';
}

function Evidence({ field }: { field: Field }) {
  const s = field.supply;
  return <div className="dh-note">
    <strong>{field.key}</strong>
    <p>{nextStep(field)} {field.conditionalOn && <>Depends on {field.conditionalOn}.</>}</p>
    <p>{num(s.measured)} of {num(field.slots)} latest listings measured at the structured input.
      {s.measured > 0 && <> {num(s.supplied)} supplied → {num(s.extracted)} extracted → {num(s.stored)} retained without conflict.</>}</p>
    <small>Counts begin at the adapter output. Unmeasured inputs include older records and ambiguous keys.
      Text extraction can supply evidence separately.</small>
    <div className="dh-scroll"><table aria-label="Field origin">
      <thead><tr><th>Origin</th><th>Slots</th><th>Applicable</th><th>Present</th><th>Uncertain</th><th>Inapplicable</th><th>Conflicts</th></tr></thead>
      <tbody>{Object.entries(field.byOrigin).map(([origin, c]) => <tr key={origin}>
        <th>{origin}</th><td>{num(c.slots)}</td><td>{num(c.eligible)}</td><td>{num(c.present)}</td>
        <td>{num(c.unknown)}</td><td>{num(c.inapplicable)}</td><td>{num(c.conflicting)}</td>
      </tr>)}</tbody></table></div>
  </div>;
}

export function FieldGaps({ category, provider, token, expected }: Filter) {
  const [report, setReport] = useState<Report>();
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [pick, select] = useState('');
  const [retry, repeat] = useState(0);
  useEffect(() => {
    if (!token || !expected) return;
    const params = new URLSearchParams({ category, token });
    if (provider) params.set('provider', provider);
    const control = new AbortController();
    const { signal } = control;
    setError(''); setReport(undefined);
    void readInventory<Report>('/api/collection/field-gaps?' + params, signal).then(data => {
      if (signal.aborted) return;
      if (data.listings !== expected) setError('Listing count changed. Refresh measures.');
      else setReport(data);
    }).catch(e => {
      if (!signal.aborted) setError(String(e).includes('409') ? 'Measurement expired. Refresh measures.' :
        'The local reader is busy or unavailable. Try again.');
    });
    return () => control.abort();
  }, [category, provider, token, expected, retry]);
  if (!expected) return <p>No retained listings for this selection. Field completeness is unknown.</p>;
  if (!token) return <p>Refresh measures to inspect fields on a consistent inventory.</p>;
  if (error) return <p role="alert">{error} <button onClick={() => repeat(n => n + 1)}>Retry</button></p>;
  if (!report) return <p role="status">Reading retained fields…</p>;
  const schema = hardwareFields(category as PartCategory);
  const rows = report.fields.filter(f => (f.key + ' ' + schema[f.key]?.label).toLowerCase().includes(filter.trim().toLowerCase()));
  const active = rows.find(f => f.key === pick) ?? rows[0];
  return <div aria-label="Field completeness" role="region">
    <div className="dh-metrics">
      <div><span>Applicable fields</span><strong>{rate(report.present, report.eligible)}</strong>
        <small>{num(report.present)} of {num(report.eligible)} slots</small></div>
      <div><span>All field slots</span><strong>{rate(report.rawPresent, report.slots)}</strong>
        <small>{num(report.rawPresent)} of {num(report.slots)} slots</small></div>
      <div><span>Applicability unknown</span><strong>{num(report.unknown)}</strong>
        <small>{num(report.inapplicable)} inapplicable</small></div>
      <div><span>Conflicts</span><strong>{num(report.conflicting)}</strong><small>Excluded from both rates</small></div>
    </div>
    <p>{num(report.listings)} latest listings across all availability states · {new Date(report.asOfMs).toLocaleString()} · {report.policy}.
      Each listing has one slot per category field. The applicable rate excludes uncertain and inapplicable slots.
      Guesses and unattributed defaults count toward neither numerator.</p>
    <div className="dh-row"><h3>Most frequent applicable gaps</h3>
      <input type="search" aria-label="Filter specification fields" placeholder="Find a field" value={filter}
        onChange={e => setFilter(e.target.value)} /></div>
    {!active ? <p>No matching fields.</p> : <>
      <p>Select a field to inspect its origin. Missing includes disputed applicable values.</p>
      <div className="dh-scroll"><table aria-label="Fields by missing count"><thead>
        <tr><th>Field</th><th>Missing</th><th>Present / applicable</th><th>All slots</th><th>Uncertain</th><th>Inapplicable</th><th>Conflicts</th></tr>
      </thead><tbody>{rows.map(f => <tr key={f.key} className={f === active ? 'dh-picked' : ''}>
        <th><button aria-pressed={f === active} onClick={() => select(f.key)}>{schema[f.key]?.label ?? f.key}</button></th>
        <td>{num(f.missing)}</td><td>{num(f.present)} / {num(f.eligible)}<small>{rate(f.present,f.eligible)}</small></td>
        <td>{rate(f.rawPresent, f.slots)}</td><td>{num(f.unknown)}</td><td>{num(f.inapplicable)}</td><td>{num(f.conflicting)}</td>
      </tr>)}</tbody></table></div>
      <Evidence field={active} />
    </>}
  </div>;
}
