import assert from 'node:assert/strict';
import { readFile, readdir, writeFile, mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { instant, scenarios } from './cases.mjs';
import { withBrowser } from './browser.mjs';
import { rehearse } from './rehearsal.mjs';

const dist = new URL('../../dist/', import.meta.url);
const html = await readFile(new URL('index.html', dist), 'utf8');
const artifacts = process.argv.includes('--screenshots') ? await mkdtemp(join(tmpdir(), 'pc-scout-shots-')) : null;
if (artifacts) console.error('Synthetic screenshots · ' + artifacts);

async function serve(app) {
  app.get('/', async (_, reply) => {
    reply.header('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:");
    return reply.type('text/html; charset=utf-8').send(html);
  });
  for (const file of await readdir(new URL('assets/', dist))) {
    if (!/^[a-z0-9_.-]+\.(js|css)$/i.test(file)) continue;
    const path = 'assets/' + file;
    app.get('/' + path, async (_, reply) => reply.type(file.endsWith('.js') ? 'text/javascript' : 'text/css')
      .send(await readFile(new URL(path, dist))));
  }
  return app.listen({ host: '127.0.0.1', port: 0 });
}

// Runs before React mounts. The presentation clock follows the ledger.
// The watermark remains visible even when the search form scrolls off screen.
function initialize(now) {
  Date.now = () => now;
  window.waitFor = async (label, predicate) => {
    const start = performance.now();
    while (!predicate()) {
      if (performance.now() - start > 15_000) throw new Error('Missing ' + label);
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  };
  window.nav = text => [...document.querySelectorAll('.nav-item')].find(b => b.textContent === text);
  addEventListener('DOMContentLoaded', () => {
    const badge = document.createElement('div');
    badge.textContent = 'SYNTHETIC TEST · Offline';
    badge.style.cssText = 'position:fixed;bottom:0;right:0;background:#222;color:white;z-index:999;padding:6px';
    document.body.append(badge);
  });
}

async function submit(name) {
  await window.waitFor('navigation', () => window.nav('Search'));
  window.nav('Search').click();
  document.querySelector('.saved-launch').click();
  const copy = () => [...document.querySelectorAll('dialog article button')].find(b => b.textContent === 'Copy filters');
  await window.waitFor('saved search', () => copy() && !copy().disabled);
  copy().click();
  await window.waitFor('filter copy', () => !document.querySelector('dialog'));
  const panel = document.querySelector('.search-panel');
  if (name === 'gaming') {
    const labels = [...panel.querySelectorAll('.checkbox-row')].filter(l => l.querySelector('input').checked);
    for (const label of ['Discrete graphics card', 'NVMe drive', 'Hard disk drive']) {
      if (!labels.some(l => l.innerText.includes(label))) throw new Error('Missing filter ' + label);
    }
  }
  if (name === 'ddr5' && !panel.innerText.includes('Saved memory limits')) throw new Error('Missing kit filters');
  if (['auction', 'closing'].includes(name) && !panel.querySelector('option[value=auction]').selected) {
    throw new Error('Missing auction filter');
  }
  window.started = performance.now();
  document.querySelector('.search-submit').click();
}

async function inspectResults(test) {
  const count = () => document.querySelector('.result-count');
  const cards = () => [...document.querySelectorAll('.listing-card')];
  await window.waitFor('completed search', () => document.querySelector('.search-submit:enabled') &&
    document.querySelector('.app-main details.status-rail'));
  const finalMs = Math.round(performance.now() - window.started);
  if (cards().length !== test.groups || count()?.textContent.includes('Preview')) throw new Error('Unexpected groups');
  if (!test.groups && !document.querySelector('.empty-state')?.textContent.includes('No matching offers')) {
    throw new Error('Expired preview survived');
  }
  const label = document.querySelector('.results-toolbar label');
  if (test.name === 'ddr5') {
    if (!label || !document.querySelector('.source-offer')) throw new Error('Missing source comparison');
    label.click();
    await window.waitFor('expanded offers', () => cards().length === test.expected.length);
  }
  const visible = cards().map(card => {
    const link = card.querySelector('.card-title a');
    const provider = /Synthetic (lab|mirror)/.exec(card.querySelector('.offer-meta').innerText)?.[1];
    if (!provider || link.origin !== 'https://192.0.2.1') throw new Error('Missing source link');
    const id = link.pathname.slice(1);
    const requireText = text => { if (!card.innerText.includes(text)) throw new Error(id + ' missing ' + text); };
    requireText('Source reported available');
    if (id === 'cheap') { requireText('Shipping unknown'); requireText('$9.00'); }
    if (id === 'kit') {
      requireText('2×16 GB'); requireText('DDR5'); requireText('UDIMM'); requireText('with shipping');
      if (link.search !== '?variant=2') throw new Error('Selected variant lost');
    }
    if (id === 'gaming') {
      requireText('Refurbished'); requireText('RTX 4070');
      requireText('Free shipping'); requireText('1000 GB NVMe + 2000 GB HDD');
    }
    if (id === 'lot') {
      for (const text of ['Whole lot of 3', 'Bid $42.00', 'Ends', 'Pickup only', 'No power', '12%']) requireText(text);
    }
    return provider + ':' + id;
  });
  const bounds = document.querySelector('.app-main');
  if (bounds.scrollWidth > bounds.clientWidth + 1 || document.body.scrollWidth > innerWidth + 1) {
    throw new Error('Horizontal overflow at ' + innerWidth);
  }
  (cards()[0] ?? document.querySelector('.empty-state')).scrollIntoView({ block: 'center' });
  return { visible, finalMs };
}

async function inspectAge(count, text, now) {
  if (now) Date.now = () => now;
  if (now) document.querySelector('.inv-filter').requestSubmit();
  else window.nav('Inventory').click();
  await window.waitFor(text, () => {
    const rows = [...document.querySelectorAll('.inv-entry')];
    return rows.length === count && rows.every(r => r.innerText.includes(text));
  });
}

const runs = [];
await withBrowser(async ({ send, evaluate, events }) => {
  await send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + initialize + ')(' + instant + ')' });
  for (const width of [1280, 390]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: width < 500 });
    for (const scenario of scenarios) {
      let renderedMs;
      const report = await rehearse(scenario, async ({ app, test, preview, age }) => {
        const address = await serve(app);
        events.length = 0;
        await send('Page.navigate', { url: address });
        await evaluate(submit, test.name);
        if (test.advanceAtPreview) {
          await evaluate(() => window.waitFor('preview', () => document.querySelector('.result-count')?.textContent.includes('Preview')));
          preview();
        }
        const { visible, finalMs } = await evaluate(inspectResults, test);
        renderedMs = finalMs;
        if (artifacts) {
          const { data } = await send('Page.captureScreenshot', { format: 'png' });
          await writeFile(join(artifacts, test.name + '-' + width + '.png'), Buffer.from(data, 'base64'), { mode: 0o600 });
        }
        const count = new Set(Object.entries(test.feeds).flatMap(([id, rows]) => rows.map(r => id + ':' + r.externalId))).size;
        if (!test.advanceAtPreview && test.name !== 'auction') {
          await evaluate(inspectAge, count, 'Source confirmed availability when checked');
          age();
          await evaluate(inspectAge, count, 'Stale observation', instant + 900_000);
        } else {
          age();
          await evaluate(inspectAge, count, 'Listed end time passed');
        }
        assert.equal(events.at(-1)?.type, 'search.completed');
        return { visible, events: [...events] };
      });
      runs.push({ width, renderedMs, ...report });
    }
  }
});
console.log(JSON.stringify({ synthetic: true, runs }, null, 2));
