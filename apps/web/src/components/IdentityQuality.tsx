import { useState } from 'react';
import type { LinkQuality } from '@pc-scout/core';
import { num, rate } from '../lib/data-health.js';

const pct = (value: number | null) => value === null ? '—' : rate(value, 1);

export function IdentityQuality({ report }: { report: LinkQuality }) {
  const [label, select] = useState('all');
  const [reverse, setReverse] = useState(false);
  if (!report) return <p>Link measurements unavailable.</p>;
  const { observed, versions, synthetic, field } = report;
  const group = synthetic.groups.find(g => g.label === label) ?? synthetic.groups[0];
  const result = group?.[reverse ? 'reversed' : 'forward'];
  return <section aria-labelledby="identity-heading">
    <h3 id="identity-heading">Product identity checks</h3>
    <p>Observed linkage · {num(observed.linked)} of {num(observed.listings)} retained listings · {rate(observed.linked, observed.listings)}</p>
    {observed.listings > 0 && <>
      <dl className="dh-details">
        <div><dt>Automatic links</dt><dd>{num(observed.automatic)}</dd></div>
        <div><dt>Manual links</dt><dd>{num(observed.manual)}</dd></div>
        <div><dt>Dismissed by operator</dt><dd>{num(observed.dismissed)}</dd></div>
        <div><dt>Ambiguous</dt><dd>{num(observed.ambiguous)}</dd></div>
        <div><dt>Vetoed</dt><dd>{num(observed.vetoed)}</dd></div>
        <div><dt>Unmatched or unclassified</dt><dd>{num(observed.unmatched)}</dd></div>
      </dl>
      <p>Open catalog decisions · {num(observed.unresolved)}. Inspect conflicts and kit revisions with the local catalog review command.</p>
      <div className="dh-scroll" role="region" tabIndex={0} aria-label="Parser versions and confidence bands"><table>
        <thead><tr><th>Parser</th><th>Linked / listings</th><th>Link rate</th><th>Open</th>
          <th>Low</th><th>Medium</th><th>High</th></tr></thead>
        <tbody>{Object.entries(versions).map(([version, v]) => <tr key={version}>
          <th scope="row">{version}</th><td>{num(v.linked)} / {num(v.listings)}</td><td>{rate(v.linked, v.listings)}</td>
          <td>{num(v.unresolved)}</td><td>{num(v.fields.low)}</td><td>{num(v.fields.medium)}</td><td>{num(v.fields.high)}</td>
        </tr>)}</tbody>
      </table></div>
      <small>Field confidence counts use the latest observation parser. Low is below 0.50, medium is 0.50 to below 0.90,
        high is at least 0.90. The ledger has no separate matching model version.</small>
    </>}
    <h4>Independent field accuracy</h4>
    <p>{field ? 'Reviewed field evidence · ' + field.suite : 'Unmeasured. No independently labeled holdout is available.'}</p>
    <div className="dh-row"><h4>Synthetic checks · {synthetic.suite}</h4>
      <select aria-label="Synthetic control group" value={label} onChange={e => select(e.target.value)}>
        {synthetic.groups.map(g => <option key={g.label} value={g.label}>{g.label === 'all' ? 'All controls' : g.label}</option>)}
      </select>
      <label><input type="checkbox" checked={reverse} onChange={e => setReverse(e.target.checked)} /> Reverse source order</label>
    </div>
    <p>Generated pair tests at revision {synthetic.revision.slice(0, 7)}, parser {synthetic.parser}. These do not measure real-world accuracy.</p>
    {result && <div aria-live="polite">
      <p>{result.support} pairs · {result.positives} same product · {result.negatives} incompatible · {result.withheld} insufficient evidence</p>
      {result.positives && result.negatives ? <>
        <dl className="dh-details">
          <div><dt>Precision</dt><dd>{pct(result.precision)}</dd></div>
          <div><dt>Recall</dt><dd>{pct(result.recall)}</dd></div>
          <div><dt>Abstained</dt><dd>{result.abstentions} / {result.support} · {rate(result.abstentions, result.support)}</dd></div>
          <div><dt>False joins / false splits</dt><dd>{result.falseJoins} / {result.falseSplits}</dd></div>
          <div><dt>Missed positives including review</dt><dd>{result.missed}</dd></div>
          <div><dt>Unsupported joins</dt><dd>{result.unsupportedJoins}</dd></div>
          <div><dt>Order disagreements</dt><dd>{group?.disagreements}</dd></div>
        </dl>
        <small>Precision and recall exclude pairs with insufficient evidence. Abstentions include every pair held for review.</small>
      </> : <small>Both positive and negative controls are required to display rates.</small>}
    </div>}
  </section>;
}
