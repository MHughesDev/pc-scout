import { randomUUID } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { PART_CATEGORIES, type DataHealth, type FreshnessPolicy, type OfferLifecycle } from '@pc-scout/core';
import { defaultRegistry } from '@pc-scout/providers';
import { readEvidence, storedLifecycle } from './freshness.js';
import { dimensions, scanPopulations, type PopulationRequest, type PopulationScan } from './populations.js';
import { scanFields, type FieldRequest } from './field-gaps.js';
import type { Snapshot } from './identity.js';

export type State = OfferLifecycle['state'];
type Cell = { provider: string; category: string; state?: State };
type Page = Cell & { token: string; cursor?: string };
type Cutoff = { stamp: string; asOfMs: number; expires: number };
type Scan = Cell & { asOfMs: number; after: number };
const categories = [...PART_CATEGORIES, 'pc', 'unknown'];
const states: State[] = ['verified_active','stale','ended','removed','unavailable','unknown'];
const registered = new Map(defaultRegistry.all().map(p => [p.definition.id,p.definition]));
const pageSize = 25;
const ttl = 300_000;

// No history join fan-out. The provider prefix of offers_source_seen bounds the
// scan. Count the entire cell but retain at most one page.
export const cellSql = `SELECT o.id, o.provider, o.last_ms, s.id sample, s.snapshot, ${readEvidence}
  FROM offers o INDEXED BY offers_source_seen JOIN observations s ON s.id=o.latest
  JOIN runs r ON r.id=s.run_id
  LEFT JOIN provider_runs p ON p.run_id=r.id AND p.provider=o.provider
  LEFT JOIN provider_quality q ON q.run_id=r.id AND q.provider=o.provider
  WHERE o.provider=? AND (CASE WHEN s.kind='pc' THEN 'pc' ELSE coalesce(s.category,'unknown') END)=?
  ORDER BY o.last_ms DESC,o.id DESC`;

export function scanCell(db: DatabaseSync, policy: FreshnessPolicy, query: Scan) {
  const {provider,category,asOfMs,state,after} = query;
  const counts = Object.fromEntries(states.map(k=>[k,0])) as Record<State,number>;
  const items = [];
  let total = 0, selected = 0;
  db.exec('BEGIN');
  try {
    for (const row of db.prepare(cellSql).iterate(provider,category)) {
      const data = JSON.parse(String(row.snapshot)) as Snapshot;
      const observedMs = Number(row.last_ms);
      const life = storedLifecycle(data,row,observedMs,asOfMs,policy);
      counts[life.state]++;
      total++;
      if (state && life.state !== state) continue;
      if (++selected <= after || items.length === pageSize) continue;
      items.push({offerId:Number(row.id),observationId:Number(row.sample),observedMs,
        title:data.title,url:data.url,listingType:data.listingType,state:life.state,evidence:life.evidence});
    }
    return {provider,category,asOfMs,counts,items,total,selected,offset:after};
  } finally { db.exec('ROLLBACK'); }
}

type Result = ReturnType<typeof scanCell>;
function offThread(file: string, policy: FreshnessPolicy, query: Scan): Promise<Result>;
function offThread(file: string, policy: FreshnessPolicy, query: FieldRequest): Promise<ReturnType<typeof scanFields>>;
function offThread(file: string, policy: FreshnessPolicy, query: PopulationScan): Promise<ReturnType<typeof scanPopulations>>;
function offThread(file: string, policy: FreshnessPolicy, query: Scan | FieldRequest | PopulationScan): Promise<unknown> {
  return new Promise((resolve,reject) => {
    const worker = new Worker(new URL('./matrix-worker.mjs',import.meta.url),{
      workerData:{file,policy,query},execArgv:[],
    });
    const timeout = setTimeout(()=>void worker.terminate(),60_000);
    worker.once('message',resolve);
    worker.once('error',reject);
    worker.once('exit',()=>{clearTimeout(timeout);reject(Error('Matrix reader stopped'));});
  });
}

function remember<T>(cache: Map<string,T>, value:T) {
  if (cache.size >= 128) cache.delete(cache.keys().next().value!);
  const key = randomUUID();
  cache.set(key,value);
  return key;
}

export class Matrix {
  private samples = new Map<string,Cutoff>();
  private cursors = new Map<string,{key:string; after:number}>();
  private labels = new Map<string,{key:string; afterLabel:string}>();
  private reading = false;
  private readonly revision;
  constructor(private readonly db: DatabaseSync, private readonly file:string, private readonly policy: FreshnessPolicy,
    private readonly clock = Date.now) {
    this.revision = db.prepare('SELECT total_changes() local, data_version other FROM pragma_data_version');
  }
  private stamp() {
    const row = this.revision.get()!;
    return row.local + '/' + row.other;
  }
  current(token:string) {
    const sample=this.samples.get(token);
    return !!sample && sample.expires>this.clock() && this.stamp()===sample.stamp;
  }
  async pin(read:()=>Promise<DataHealth>) {
    const stamp = this.stamp();
    const h = await read();
    // Do not attach an older in-flight measurement to a newer revision.
    const token = stamp === this.stamp() ? remember(this.samples,{stamp,asOfMs:h.asOfMs,expires:this.clock()+ttl}) : null;
    return {...h,matrixToken:token};
  }
  // Field reports share the matrix's revision check, time limit and single reader.
  async fields(q: FieldRequest) {
    const sample = this.samples.get(q.token);
    if (!sample || sample.expires <= this.clock() || sample.stamp !== this.stamp()) return;
    if (this.reading) throw Error('Reader busy');
    this.reading = true;
    try {
      const report = this.file === ':memory:' ? scanFields(this.db, q) : await offThread(this.file, this.policy, q);
      if (sample.stamp !== this.stamp() || sample.expires <= this.clock()) return;
      return { ...report, asOfMs: sample.asOfMs };
    } finally { this.reading = false; }
  }
  async populations(q: PopulationRequest) {
    const sample = this.samples.get(q.token);
    const key = JSON.stringify([q.token,q.dimension,q.provider,q.category]);
    const cursor = q.cursor && this.labels.get(q.cursor);
    if (!sample || sample.expires<=this.clock() || sample.stamp!==this.stamp() ||
        (q.cursor && (!cursor || cursor.key!==key))) return;
    if (this.reading) throw Error('Reader busy');
    this.reading = true;
    try {
      const query = {...q,asOfMs:sample.asOfMs,afterLabel:cursor ? cursor.afterLabel : ''};
      const {afterLabel,...result} = this.file === ':memory:' ? scanPopulations(this.db,this.policy,query)
        : await offThread(this.file,this.policy,query);
      if (sample.stamp!==this.stamp() || sample.expires<=this.clock()) return;
      return {...result,next:afterLabel ? remember(this.labels,{key,afterLabel}) : null};
    } finally { this.reading = false; }
  }
  async page(q: Page) {
    const sample = this.samples.get(q.token);
    const key = JSON.stringify([q.token,q.provider,q.category,q.state]);
    const cursor = q.cursor && this.cursors.get(q.cursor);
    if (!sample || sample.expires<=this.clock() || sample.stamp!==this.stamp() ||
        (q.cursor && (!cursor || cursor.key!==key))) return;
    if (this.reading) throw Error('Reader busy');
    this.reading = true;
    try {
      const query = {...q,asOfMs:sample.asOfMs,after:cursor ? cursor.after : 0};
      const result = this.file === ':memory:' ? scanCell(this.db,this.policy,query)
        : await offThread(this.file,this.policy,query);
      if (sample.stamp!==this.stamp() || sample.expires<=this.clock()) return;
      const after = result.offset+result.items.length;
      return {...result,next:after < result.selected ? remember(this.cursors,{key,after}) : null};
    } finally { this.reading = false; }
  }
}

export function registerMatrix(app: FastifyInstance, matrix: Matrix) {
  const token = {type:'string',pattern:'^[0-9a-f-]{36}$'};
  app.get<{Querystring: PopulationRequest}>('/api/collection/populations', {schema:{querystring:{
    type:'object', required:['dimension','token'], additionalProperties:false,
    properties:{dimension:{type:'string',enum:dimensions}, provider:{type:'string',minLength:1,maxLength:160},
      category:{type:'string',enum:categories}, token, cursor:token},
  }}}, async (req,reply)=>{
    reply.header('Cache-Control','no-store');
    try {
      const report = await matrix.populations(req.query);
      if (!report) return reply.code(409).send({error:'Measurement expired or changed. Refresh measures.'});
      return report;
    } catch { return reply.code(503).send({error:'Population reader unavailable. Retry shortly.'}); }
  });
  app.get<{Querystring: FieldRequest}>('/api/collection/field-gaps', { schema: { querystring: {
    type:'object', required:['category','token'], additionalProperties:false,
    properties:{provider:{type:'string',minLength:1,maxLength:160},category:{type:'string',enum:PART_CATEGORIES},token},
  } } }, async (req, reply) => {
    reply.header('Cache-Control','no-store');
    try {
      const result = await matrix.fields(req.query);
      if (!result) return reply.code(409).send({error:'Measurement expired or changed. Refresh measures.'});
      return result;
    } catch { return reply.code(503).send({error:'Field reader unavailable. Retry shortly.'}); }
  });
  app.get<{Querystring: Page}>('/api/collection/matrix',{schema:{querystring:{
    type:'object',required:['provider','category','token'],additionalProperties:false,
    properties:{provider:{type:'string',minLength:1,maxLength:160}, category:{type:'string',enum:categories},
      state:{type:'string',enum:states}, token, cursor:token},
  }}}, async (req,reply) => {
    reply.header('Cache-Control','no-store');
    const q = req.query;
    try {
      const page = await matrix.page(q);
      if (!page) return reply.code(409).send({error:'Measurement expired or changed. Refresh measures.'});
      const source = registered.get(q.provider);
      const kind = q.category === 'pc' ? 'pc' : 'part';
      const supported = source?.kinds.includes(kind) && (kind === 'pc' || q.category === 'unknown' ||
        !source.categories || source.categories.some(c=>c===q.category));
      const scope = page.total ? 'retained' : !source ? 'unknown' : supported ? 'empty' : 'unsupported';
      return {...page,scope};
    } catch { return reply.code(503).send({error:'Matrix reader unavailable. Retry shortly.'}); }
  });
}
