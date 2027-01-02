// Independent audit. Never use the summary, offers.latest, or the application's
// lifecycle classifier to decide which observation or stock signal to count.
import { parseFreshnessMinutes } from '@pc-scout/core';

const day = 86_400_000;
const sum = (rows, key) => rows.reduce((n, row) => n + row[key], 0);
export function independent(db, asOfMs, policy = new Map()) {
  const started = performance.now();
  if (!Number.isSafeInteger(asOfMs) || asOfMs < 0 || asOfMs > 8.64e15) throw Error('Bad cutoff');
  const ms = (provider, market) => {
    const region = /^[A-Z]{2}$/.test(market ?? '') ? market : '*';
    return 60000 * (policy.get('@' + provider.toLowerCase()) ?? policy.get(region) ??
      policy.get('*') ?? (region === '*' ? 5 : 15));
  };
  db.function('window_ms', { deterministic: true }, ms);
  db.function('close_ms', { deterministic: true }, (instant, date) => {
    if (instant == null && date == null) return null;
    const n = Date.parse(instant ?? date);
    if (!Number.isFinite(n)) return -1;
    if (instant != null) return n;
    return new Date(n).toISOString().slice(0, 10) === date ? n + day : -1;
  });
  db.exec('BEGIN');
  try {
    const counts = db.prepare(`SELECT
      (SELECT count(*) FROM products) products, (SELECT count(*) FROM offers) listings,
      (SELECT count(*) FROM runs) runs, (SELECT count(*) FROM observations) observations,
      (SELECT count(*) FROM observations WHERE substr(run_id,1,7)='import:') fileRows,
      (SELECT count(*) FROM offers WHERE substr(provider,1,7)='import-') fileListings,
      (SELECT count(*) FROM seller_scopes) sellerListings,
      (SELECT count(DISTINCT provider) FROM offers JOIN seller_scopes m ON m.offer_id=offers.id
        WHERE m.marketplace=0) directStores,
      (SELECT count(*) FROM (SELECT DISTINCT o.provider, CASE WHEN m.marketplace=1
        THEN substr(o.external_id,1,instr(o.external_id,':')-1) ELSE '' END
        FROM offers o JOIN seller_scopes m ON o.id=m.offer_id)) uniqueSellers,
      (SELECT count(*) FROM saved_searches WHERE enabled AND next_ms<=:t AND coalesce(lease_ms,0)<=:t) due,
      (SELECT count(*) FROM pragma_foreign_key_check) brokenReferences,
      page_count * page_size databaseBytes, freelist_count * page_size freeBytes
      FROM pragma_page_count, pragma_page_size, pragma_freelist_count`).get({t:asOfMs});
    if (!counts.sellerListings) counts.uniqueSellers = null;
    const latest = db.prepare(`WITH head AS (
      SELECT o.id, o.provider, o.latest, o.last_ms, s.id sample, s.observed_ms observed, s.amount, s.format,
        s.snapshot json, d.product_id product, r.started_ms start, r.finished_ms finish,
        close_ms(s.snapshot->>'endsAt',s.snapshot->>'endsOn') deadline,
        window_ms(o.provider,s.snapshot->>'region') ttl,
        r.outcome='completed' AND p.state='done' AND p.rejected=0 AND q.partial=0
          AND q.cache_hits=0 AND q.requests>0 AND q.layout_errors=0 AND q.unreconciled=0 good,
        s.snapshot->>'availability' stock, s.snapshot->>'quantity' qty
      FROM offers o LEFT JOIN observations s ON s.id=(SELECT id FROM observations
        WHERE offer_id=o.id ORDER BY observed_ms DESC,id DESC LIMIT 1)
      LEFT JOIN runs r ON r.id=s.run_id LEFT JOIN provider_runs p ON p.run_id=r.id AND p.provider=o.provider
      LEFT JOIN provider_quality q ON q.run_id=r.id AND q.provider=o.provider
      LEFT JOIN product_decisions d ON d.offer_id=o.id AND d.active
    ), classified AS (
      SELECT *, CASE
        WHEN start IS NULL OR start<0 OR start>observed OR observed>finish OR finish>:t OR deadline=-1 THEN 'unknown'
        WHEN deadline<=:t THEN 'ended' WHEN start+ttl<=:t THEN 'stale'
        WHEN NOT coalesce(good,0) OR (qty IS NOT NULL AND (typeof(qty)<>'integer' OR qty<0)) THEN 'unknown'
        WHEN stock='removed' AND coalesce(qty,0)=0 THEN 'removed'
        WHEN stock='unavailable' OR (qty=0 AND coalesce(stock,'') NOT IN ('active','removed')) THEN 'unavailable'
        WHEN stock='active' AND coalesce(qty,1)>0 THEN 'verified_active' ELSE 'unknown' END state
      FROM head
    ), prices AS (
      SELECT product FROM classified WHERE product IS NOT NULL AND state='verified_active' AND format='fixed'
        AND amount>0 AND NOT coalesce(json->>'isLot',0) AND NOT coalesce(json->>'lotSize',0)
        AND NOT EXISTS (SELECT 1 FROM json_each(json,'$.flags') WHERE value IN ('lot','bundle'))
      GROUP BY product
    )
    SELECT state,count(*) n,count(product) linked,count(*) FILTER (WHERE sample IS NULL OR latest IS NOT sample
      OR last_ms IS NOT observed) badPointers,(SELECT count(*) FROM prices) priced FROM classified GROUP BY state`)
      .all({t:asOfMs});
    const lifecycle = Object.fromEntries(['unknown','stale','ended','unavailable','removed','verified_active']
      .map(key => [key, latest.find(r=>r.state===key)?.n ?? 0]));
    const recent = db.prepare(`SELECT count(*) FILTER (WHERE observed_ms>:h AND observed_ms<=:t) pastHour,
      count(*) FILTER (WHERE observed_ms>:d AND observed_ms<=:t) pastDay,
      count(*) FILTER (WHERE saved_ms>:h AND saved_ms<=:t AND origin<>'file') savedHour,
      count(*) FILTER (WHERE saved_ms>:d AND saved_ms<=:t AND origin<>'file') savedDay
      FROM observations LEFT JOIN collection_events USING(run_id) WHERE run_id NOT LIKE 'import:%'`)
      .get({t:asOfMs,h:asOfMs-day/24,d:asOfMs-day});
    const http = db.prepare(`SELECT sum(ok) successfulRequests,coalesce(sum(requests),0) measuredRequests
      FROM http_outcomes JOIN provider_quality USING(run_id,provider) JOIN runs ON runs.id=run_id
      WHERE finished_ms>? AND finished_ms<=?`).get(asOfMs-7*day,asOfMs);
    return { ...counts, ...recent, ...http, lifecycle, linked:sum(latest,'linked'),
      priced:latest[0]?.priced ?? 0, badPointers:sum(latest,'badPointers'), asOfMs,
      sqlMs:performance.now()-started };
  } finally { db.exec('ROLLBACK'); }
}

import Fastify from 'fastify';
import { readFileSync } from 'node:fs';
import { registerInventory } from '../src/inventory/routes.ts';
import { registerMarket } from '../src/market/index.ts';
import { loadWeeks } from '../src/market/refresh.mjs';
import { loadCatalog } from '../src/market/catalog/store.ts';
import { loadHistories } from '../src/market/histories/store.ts';
import { loadStorage } from '../src/market/storage/store.ts';

export function compareHealth(sql, health, ledger) {
  const rows = [];
  function check(metric, unit, expected, actual) {
    const status = expected === null && actual === null ? 'unsupported'
      : Number.isSafeInteger(expected) && expected === actual ? 'matched' : 'discrepant';
    rows.push({ metric, unit, expected, actual: actual ?? null, status });
  }
  for (const [unit, keys] of Object.entries({
    listings:['listings','linked','sellerListings'], products:['products','priced'],
    observations:['observations','pastHour','pastDay','savedHour','savedDay'],
    requests:['successfulRequests','measuredRequests'], bytes:['databaseBytes','freeBytes'],
    'provider-scoped sellers':['uniqueSellers'], providers:['directStores'], searches:['due'], 'UTC ms':['asOfMs'],
  })) for (const key of keys) check(key, unit, sql[key], health[key]);
  for (const [key,n] of Object.entries(sql.lifecycle)) check('lifecycle.'+key,'listings',n,health.lifecycle[key]);
  check('imported.listings','listings',sql.fileListings,health.imported.listings);
  check('imported.observations','observations',sql.fileRows,health.imported.observations);
  check('matrix','listings',sql.listings,health.providers.reduce((n,p) =>
    n+Object.values(p.categories).reduce((a,b)=>a+b,0),0));
  check('providers.verified','listings',sql.lifecycle.verified_active,sum(health.providers,'verified'));
  check('ledger.offers','listings',sql.listings,ledger.offers);
  check('ledger.observations','observations',sql.observations,ledger.observations);
  check('ledger.runs','runs',sql.runs,ledger.runs);
  check('badPointers','listings',0,sql.badPointers);
  check('brokenReferences','rows',0,sql.brokenReferences);
  return rows;
}

async function publications(read) {
  // Count the validated bundled rows, never the size of a paged response.
  const { weeks } = loadWeeks(null);
  const entries = weeks.flatMap(w => w.rows);
  const regional = ['ram','hdd','ssd-small','ssd-medium','ssd-large'].flatMap(file =>
    JSON.parse(readFileSync(new URL('../src/market/regional/'+file+'.json',import.meta.url),'utf8')));
  // The fifth panel repeats earlier ZIP observations. Its derivative contains
  // only incremental title/day/price cells, independently of the API counters.
  const extension = JSON.parse(readFileSync(new URL('../src/market/regional/ram-extension.json',import.meta.url),'utf8'));
  regional.push(...extension.rows);
  const expected = [
    ['pricify.ids','publisher IDs',new Set(entries.map(row=>row[0])).size,'','coverage.products'],
    ['pricify.days','daily lows',entries.reduce((n,r)=>n+r[9].filter(d=>d[0]!=null).length,0),'','coverage.observations'],
    ['costInflation.points','dated prices',regional.reduce((n,r)=>n+r[2].length,0),'/regional','coverage.observations'],
    ['techFuel.catalog','asks',loadCatalog(null).days.reduce((n,d)=>n+d.rows.length,0),'/catalog','observations'],
    ['techFuel.histories','group-days',loadHistories(null).series.reduce((n,s)=>n+s.rows.length,0),'/histories','observations'],
    ['1TB.storage','asks',loadStorage(null).rows.length,'/storage','coverage.observations'],
  ];
  const rows = [];
  for (const [metric,unit,count,path,key] of expected) {
    const res = await read('/api/market'+path+'?offset=100000');
    const actual = key.split('.').reduce((v,k)=>v?.[k],res);
    rows.push({metric,unit,expected:count,actual:actual ?? null,status:count===actual?'matched':'discrepant'});
  }
  return rows;
}

export async function reconcile(db, ledger, asOfMs, policy, includeBundles = true) {
  const start = performance.now();
  const sql = independent(db,asOfMs,policy);
  const app = Fastify();
  try {
    // Force the same clock on the real route and ledger, without patching Date
    // or accepting a caller-controlled cutoff on the public HTTP interface.
    registerInventory(app,{measure:()=>ledger.measure(asOfMs)},null);
    if (includeBundles) registerMarket(app,null);
    const read = async url => {
      const response = await app.inject({method:'GET',url});
      if (response.statusCode !== 200) throw Error('Audit route unavailable');
      return response.json();
    };
    const rows = compareHealth(sql,await read('/api/collection/health'),ledger.summary());
    if (includeBundles) rows.push(...await publications(read));
    const count = state => rows.filter(row=>row.status===state).length;
    return { asOfMs, sqlMs:sql.sqlMs, elapsedMs:performance.now()-start, matched:count('matched'),
      unsupported:count('unsupported'), discrepant:count('discrepant'), bundles:includeBundles, rows };
  } finally { await app.close(); }
}

import { copyFileSync, existsSync, lstatSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { Ledger } from '../src/inventory/ledger.ts';
import { INVENTORY_SCHEMA_VERSION } from '../src/inventory/database.ts';

export async function audit(file, asOfMs = Date.now(), policy = new Map(), bundles = true) {
  // Opening a WAL database even read-only can create adjacent SQLite sidecars.
  // Never open the supplied file with SQLite. Require a closed, standalone backup.
  if (process.env.PC_SCOUT_ARCHIVE_WITNESS) throw Error('Independent archive validation required');
  const dir = mkdtempSync(join(tmpdir(),'pc-audit-'));
  const copy = join(dir,'snapshot.sqlite');
  let db, ledger;
  try {
    if (file) {
      const inspect = () => {
        const stat = lstatSync(file,{bigint:true});
        if (!stat.isFile() || !stat.size || ['-wal','-shm','-journal'].some(s=>existsSync(file+s))) {
          throw Error('Closed snapshot required');
        }
        return [stat.dev,stat.ino,stat.size,stat.ctimeNs].join('/');
      };
      const before = inspect();
      copyFileSync(file,copy);
      if (before !== inspect()) throw Error('Snapshot changed');
      const probe = new DatabaseSync(copy,{readOnly:true});
      try {
        if (probe.prepare('PRAGMA user_version').get().user_version !== INVENTORY_SCHEMA_VERSION ||
          probe.prepare("SELECT 1 FROM sqlite_schema WHERE name='archive_seal'").get()) {
          throw Error('Unsupported snapshot');
        }
      } finally { probe.close(); }
    }
    ledger = new Ledger(copy,new Set(),policy);
    db = new DatabaseSync(copy,{readOnly:true});
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF');
    return { scope:file?'standalone snapshot':'empty installation',
      ...await reconcile(db,ledger,asOfMs,policy,bundles) };
  } finally {
    db?.close();
    ledger?.close();
    rmSync(dir,{recursive:true,force:true});
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [, , file, cutoff, ...rest] = process.argv;
    if (rest.length || file === '') throw Error('Invalid arguments');
    const result = await audit(file,cutoff === undefined ? Date.now() : Number(cutoff),
      parseFreshnessMinutes(process.env.PC_SCOUT_FRESHNESS_MINUTES));
    console.log(JSON.stringify(result,null,2));
    if (result.discrepant) process.exitCode = 1;
  } catch {
    console.error('Audit unavailable. Use a closed, current-schema, unenrolled backup and optional epoch milliseconds.');
    process.exitCode = 2;
  }
}
