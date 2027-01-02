import { useEffect, useState } from 'react';
import { observedAt, readInventory } from '../lib/inventory.js';

type Point = {
  id: number; observedMs: number | null; savedMs: number | null; origin: string | null;
  parser: number; hardwareRevision: string | null; state: string; evidence: string;
  claim: { value: string | number | boolean | null; status: string; source: string | null;
    unit?: string | null; confidence: number | null };
};
type Trace = {
  offer: number; observation: number; provider: string | null; region: string | null;
  field: string; options: string[]; points: Point[]; boundary: string | null; asOfMs: number;
  decisions: { id: number; reason: string; product: number | null; observation: number;
    previous: number | null; active: boolean; at: number }[];
  moreDecisions: boolean;
};

const friendly = (code: string) => code.replaceAll('_', ' ');
const time = (value: number | null) => value == null ? 'Unknown' : observedAt(value);
function Observation({ point: p }: { point: Point }) {
  const { claim: c } = p;
  return <>
    <p><strong>{c.value == null ? friendly(c.status) : String(c.value) + (c.unit ? ' ' + c.unit : '')}</strong>
      {c.value != null && ' · ' + friendly(c.status)} · {friendly(p.state)} ({friendly(p.evidence)})</p>
    <dl className="inv-times">
      <div><dt>Observed</dt><dd>{time(p.observedMs)}</dd></div>
      <div><dt>Saved</dt><dd>{time(p.savedMs)}</dd></div>
      <div><dt>Collection</dt><dd>{p.origin ?? 'Unknown'}</dd></div>
      <div><dt>Transformation</dt><dd>{friendly(c.source ?? 'Unknown')}</dd></div>
      <div><dt>Parser / field revision</dt><dd>{p.parser} / {p.hardwareRevision ?? 'Unknown'}</dd></div>
      <div><dt>Parser confidence</dt><dd>{c.confidence == null ? 'Unknown' : c.confidence}</dd></div>
    </dl>
  </>;
}

function Detail({ offer, observation, initial }: { offer: number; observation: number; initial: string }) {
  const [field, choose] = useState(initial);
  const [data, show] = useState<Trace | null>();
  useEffect(() => {
    const controller = new AbortController();
    const url = '/api/inventory/' + offer + '/trace?observationId=' + observation + '&field=' + encodeURIComponent(field);
    void readInventory<Trace>(url, controller.signal).then(t => {
      if (!controller.signal.aborted) show(t.offer === offer && t.observation === observation &&
        t.field === field && t.points[0]?.id === observation ? t : null);
    }).catch(() => { if (!controller.signal.aborted) show(null); });
    return () => controller.abort();
  }, [offer, observation, field]);
  if (data === null) return <p role="alert">Evidence unavailable, changed or erased. Refresh inventory to check.</p>;
  if (!data) return <p role="status">Reading evidence…</p>;
  return <>
    <label>Claim <select style={{maxWidth: '100%'}} value={field} onChange={e => choose(e.target.value)}>
      {data.options.map(code => <option key={code} value={code}>{friendly(code)}</option>)}
    </select></label>
    {field !== data.field ? <p role="status">Reading evidence…</p> : <>
      <p>{data.provider ?? 'Unknown source'} · {data.region ?? 'Unknown region'} · Offer #{offer}
        {' '}· Evaluated {time(data.asOfMs)}</p>
      <Observation point={data.points[0]!} />
      <p>Amounts retain the source currency and exclude additional costs. Parser confidence describes extraction.
        A stale record cannot confirm a current offer. Conflicting values and restricted text are withheld.</p>
    </>}
  </>;
}

export function EvidenceTrace({ offer, observation, initial }: { offer: number; observation: number; initial: string }) {
  const [open, setOpen] = useState(false);
  return <details onToggle={e => setOpen(e.currentTarget.open)} style={{overflowWrap: 'anywhere'}}>
    <summary>Inspect claim evidence</summary>
    {open && <Detail key={offer + '-' + observation} offer={offer} observation={observation} initial={initial} />}
  </details>;
}
