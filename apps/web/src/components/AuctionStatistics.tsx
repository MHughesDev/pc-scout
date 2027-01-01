import { useState } from 'react';
import data from '../data/bidprowl-statistics.json';
import { displayCents, researchRows } from '../lib/auction-statistics.js';

function ResearchTable() {
  const [regional, setRegional] = useState(false);
  const [scope, setScope] = useState('');
  const [period, setPeriod] = useState('');
  const { source, labels, months, rows } = researchRows(data, regional, scope, period);
  return <>
    <p>BidProwl reports monthly prices for US government surplus lots. A lot can contain multiple items.
      Group totals may overlap. They cannot establish a unit price, a specific product’s value or an individual sale.</p>
    <div className="auction-tools">
      <label>Published series<select value={regional ? 'regions' : 'items'} onChange={event => {
        setRegional(event.target.value === 'regions');
        setScope('');
        setPeriod('');
      }}>
        <option value="items">PC families</option>
        <option value="regions">Electronics by state</option>
      </select></label>
      <label>{regional ? 'State or district' : 'Hardware'}<select value={scope} onChange={event => setScope(event.target.value)}>
        <option value="">All {regional ? 'regions' : 'families'}</option>
        {labels.map(label => <option key={label}>{label}</option>)}
      </select></label>
      <label>Month<select value={period} onChange={event => setPeriod(event.target.value)}>
        <option value="">All months</option>
        {months.map(month => <option key={month}>{month}</option>)}
      </select></label>
    </div>
    <p>{regional
      ? 'Electronics includes non-PC lots. The 25th and 75th percentiles bound the middle half of the reported distribution. Unspecified regions are separate from state results.'
      : 'Each family combines models and configurations across the source. Location and percentiles are unavailable for this series.'}</p>
    <strong role="status">{rows.length ? rows.length + ' monthly ' + (rows.length === 1 ? 'summary' : 'summaries')
      : 'No published values for these filters. Try a different month or group.'}</strong>
    {rows.length > 0 && <div className="inv-scroll quality-list" role="region" aria-label="Monthly auction statistics" tabIndex={0}>
      <table>
        <thead><tr>
          <th>{regional ? 'Electronics region' : 'Hardware group'}</th><th>Month</th><th>Reported lots</th>
          {regional && <th>25th percentile</th>}<th>Median</th><th>{regional ? '75th percentile' : 'Average'}</th>
        </tr></thead>
        <tbody>{rows.map(row => <tr key={row.label + row.month}>
          <td>{row.label}</td><td>{row.month}{row.partial && ' · partial'}</td><td>{row.count.toLocaleString()}</td>
          {'p25' in row && <td>{displayCents(row.p25)}</td>}
          <td>{displayCents(row.median)}</td><td>{displayCents('p75' in row ? row.p75 : row.average)}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    <p>Downloaded {data.captured} from <a href={data.published} target="_blank" rel="noopener noreferrer">BidProwl Research</a>.
      {' '}PC Scout selected {source.cells.length} of {source.rows.toLocaleString()} published cells
      from the <a href={source.url} target="_blank" rel="noopener noreferrer">source CSV</a> and converted USD cents to dollars.
      {' '}<a href={data.license} target="_blank" rel="noopener noreferrer">CC BY 4.0</a>.</p>
  </>;
}

export function AuctionStatistics() {
  const [open, setOpen] = useState(false);
  return <details className="quality auction-archive" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>US surplus price statistics · Monthly medians and sample sizes</summary>
    {open && <ResearchTable />}
  </details>;
}
