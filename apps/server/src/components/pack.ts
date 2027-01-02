import { stage } from './review.js';
// Offline release builder. Read only committed objects at the reviewed pins.
// Never execute upstream scripts, follow URLs or include worktree changes.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { ComponentReference, ReferenceSource } from '@pc-scout/core';
import { check, decode, digest, releases, validate } from './snapshot.js';

const [, , api, fuel, output, apiSha, fuelSha] = process.argv;
check(api && fuel && output && [5,7].includes(process.argv.length),
  'usage: pack.ts TECHAPI_CLONE TECHFUEL_CLONE NEW_DIRECTORY [TECHAPI_COMMIT TECHFUEL_COMMIT]');
const selected = structuredClone(releases);
function committed(cwd: string, source: ReferenceSource, paths: string[]) {
  const override = source === 'techapi' ? apiSha : fuelSha;
  const commit = override ?? releases[source].commit;
  check(/^[a-f0-9]{40}$/.test(commit), 'commit');
  const git = (args: string[], input?: string) => execFileSync('git', ['--no-replace-objects', ...args],
    { cwd, input, maxBuffer: 40_000_000, env: { ...process.env, GIT_NO_LAZY_FETCH: '1' } });
  const committed = git(['show', '-s', '--format=%cI', commit]).toString().trim();
  check(override || committed === releases[source].committed, 'commit date');
  selected[source] = { ...releases[source], commit, committed };
  const entries = git(['ls-tree', '-r', commit, '--', ...paths]).toString().trimEnd().split('\n').map(line => {
    const match = /^100644 blob ([0-9a-f]{40})\t(.+)$/.exec(line);
    check(match, 'unexpected upstream tree entry');
    return { hash: match[1]!, path: match[2]! };
  });
  const batch = git(['cat-file', '--batch'], entries.map(e => e.hash + '\n').join(''));
  let offset = 0;
  return entries.map(({ hash, path }) => {
    const end = batch.indexOf(10, offset);
    const [id, type, size] = batch.toString('ascii', offset, end).split(' ');
    check(hash === id && type === 'blob' && Number(size) <= 500_000, 'source object');
    const bytes = batch.subarray(end + 1, end + 1 + Number(size));
    check(bytes.length === Number(size), 'source object size');
    offset = end + 2 + bytes.length;
    return { path, text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
  });
}

// Keep original unit-bearing keys, including GHz vs MHz and TGP vs TDP.
const apiKeys = [
  'segment architecture socket socket_slug process_node cores threads p_cores e_cores base_clock_ghz boost_clock_ghz',
  'l3_cache_mb tdp_w max_tdp_w integrated_graphics memory_support memory_gb memory_type memory_bus_bit',
  'memory_bandwidth_gbps base_clock_mhz boost_clock_mhz pcie_version cuda_cores stream_processors fp32_tflops',
  'rt_cores tensor_cores aliases series sockets cpu_overclocking memory_types max_memory_gb usb_ports sata_ports',
  'process_nm package_type pin_count kind gpu_name gpu_clock_mhz gpu_cores modem transistors_billion npu_tops',
  'ram_gb storage_gb weight_g os os_version cpu gpu cpu_name gpu_type device_category size_inch panel_type resolution refresh_hz',
].join(' ');
const fuelKeys = [
  'cores threads boost_ghz tdp_w socket ram_type supported_chipsets vram_gb tgp_w length_mm pcie chipset form_factor',
  'ram_slots ram_max_gb m2_slots pcie_gen capacity_gb kit speed_mtps cas_latency interface read_mbps write_mbps',
  'wattage_w efficiency modular pcie_5_connectors supports_form_factors max_gpu_length_mm max_cpu_cooler_mm',
].join(' ');
function fields(input: Record<string, unknown>, allow: string) {
  const result: ComponentReference['fields'] = {};
  function add(key: string, value: unknown) {
    // Seven truncated CPU sockets have a leading tab. Suppress the affected cells.
    if (key === 'socket' && String(value).includes('\t')) return;
    if (value == null || value === 'Unknown' || value === 'N/A' || (Array.isArray(value) && !value.length)) return;
    result[key] = value as ComponentReference['fields'][string];
  }
  for (const key of allow.split(' ')) add(key, input[key]);
  for (const key of ['specs', 'display', 'cpu_config']) {
    for (const [sub, value] of Object.entries(input[key] ?? {})) add(key + '.' + sub, value);
  }
  return result;
}
const paths = releases.techapi.groups.map(k => 'data/' + k);
const files = committed(api, 'techapi', ['data/LICENSE.md', ...paths]);
check(files.find(f => f.path === 'data/LICENSE.md')?.text.includes(releases.techapi.terms) &&
  digest(Buffer.from(files.find(f => f.path === 'data/LICENSE.md')!.text)) ===
  '8a21d577379ffe8adc08ab6bb0860ba6f549fc758620ddede7c758bdcb6be073', 'TechAPI license');
const omitted: string[] = [];
const techapi: ComponentReference[] = [];
for (const { path, text } of files) {
  if (path === 'data/LICENSE.md') continue;
  const group = path.split('/')[1]!;
  const r = JSON.parse(text);
  check(basename(path) === r.slug + '.json', 'file identity');
  if (group === 'monitor' && r.variant?.source_dataset === 'amazon-monitor-durjoychandrapaul') { omitted.push(r.slug); continue; }
  const precision = r.release_date_precision;
  check(!precision || precision === 'year' || precision === 'month', 'date precision');
  techapi.push({ source: 'techapi', group, id: r.slug, name: r.name, maker: r.manufacturer ?? r.brand,
    base: r.base_model_slug, variant: r.variant, release: r.release_date?.slice(0, precision === 'year' ? 4 : precision === 'month' ? 7 : 10),
    publisherVerified: r.verified, citations: r.source_urls, fields: fields(r, apiKeys) });
}
// A removed provenance marker must never re-admit a withheld monitor.
check(omitted.length === 231 && digest(Buffer.from(JSON.stringify(omitted.sort()))) ===
  '0b971aa692b40a025882773d3ce61467a5c29bb0a9490b114dbc3e45e3517d8a', 'monitor exclusion review');
const filesFuel = committed(fuel, 'techfuel', ['LICENSE', 'pc-builder-parts.json']);
check(digest(Buffer.from(filesFuel.find(f => f.path === 'LICENSE')!.text)) ===
  '9ba9550ad48438d0836ddab3da480b3b69ffa0aac7b7878b5a0039e7ab429411', 'TechFuel license text');
const dataset = JSON.parse(filesFuel.find(f => f.path === 'pc-builder-parts.json')!.text);
check(dataset._meta.license_url === releases.techfuel.terms && dataset._meta.license === releases.techfuel.license, 'TechFuel license');
const techfuel: ComponentReference[] = [];
for (const group of releases.techfuel.groups) for (const row of dataset[group]) {
  techfuel.push({ source: 'techfuel', group, id: row.id, maker: row.vendor, name: row.model,
    publisherCheckDate: row.last_verified, citations: row.source ? [row.source] : [], fields: fields(row, fuelKeys) });
}

function publish(dir: string, source: ReferenceSource, rows: ComponentReference[]) {
  const root = join(dir, source);
  mkdirSync(root);
  const chunks: { sha256: string; records: number }[] = [];
  const lines: string[] = [];
  let bytes = 0;
  function flush() {
    const data = Buffer.from(lines.join(''));
    const entry = { sha256: digest(data), records: lines.length };
    decode(data, entry);
    writeFileSync(join(root, chunks.length + '.jsonl'), data, { flag: 'wx' });
    chunks.push(entry);
    bytes = lines.length = 0;
  }
  for (const row of rows) {
    const line = JSON.stringify(row) + '\n';
    if (bytes + Buffer.byteLength(line) > 265_000) flush();
    lines.push(line);
    bytes += Buffer.byteLength(line);
  }
  if (bytes) flush();
  const manifest = { ...selected[source], chunks };
  writeFileSync(join(root, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  console.log(source, rows.length, chunks.length);
}
validate('techapi', techapi);
validate('techfuel', techfuel);
stage(output, dir => {
  publish(dir, 'techapi', techapi);
  publish(dir, 'techfuel', techfuel);
});
