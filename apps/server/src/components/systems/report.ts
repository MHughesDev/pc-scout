import { SYSTEM_TYPES, configurationRoles, type PcSpecs } from '@pc-scout/core';
import { loadReferences, releases } from '../snapshot.js';
import { loadSnapshots } from '../../energy/snapshot.js';

export function configurationCoverage(items: readonly PcSpecs[]) {
  if (items.length > 50000) throw new RangeError('Configuration page too large');
  return [...SYSTEM_TYPES, 'unclassified' as const].map(type => {
    const rows = items.filter(s => (s.systemType && SYSTEM_TYPES.includes(s.systemType) ? s.systemType : 'unclassified') === type);
    let configured = 0, absent = 0, optional = 0, disputed = 0, options = 0;
    for (const row of rows) for (const role of configurationRoles) {
      const state = row.configuration?.[role];
      if (state?.state === 'configured') configured++;
      if (state?.state === 'absent') absent++;
      if (state?.state === 'optional') optional++;
      if (state?.state === 'disputed') disputed++;
      options += state?.options.length ?? 0;
    }
    const cells = rows.length * configurationRoles.length;
    return { type, records: rows.length, cells, configured, absent, optional, disputed, options,
      unknown: cells - configured - absent - optional - disputed, fraction: cells ? configured / cells : null };
  });
}

// Never join by display name, family, certification code or processor label.
export function systemPublications() {
  const laptops = loadReferences().filter(r => r.source === 'techapi' && r.group === 'laptop');
  const families = new Map<string, number>();
  for (const r of laptops) families.set(r.base ?? r.id, (families.get(r.base ?? r.id) ?? 0) + 1);
  const population = {
    processor: ['cpu', 'cpu_name'], graphics: ['gpu', 'gpu_name'], ram: ['ram_gb'], storage: ['storage_gb'],
  };
  const withFields = laptops.map(row => Object.values(population)
    .map(keys => keys.some(k => row.fields[k] !== undefined)));
  const source = releases.techapi;
  const techapi = {
    commit: source.commit, license: source.license, credit: source.credit, url: source.url,
    records: laptops.length, bases: families.size, multiple: [...families.values()].filter(count => count > 1).length,
    variantRows: laptops.filter(r => !!r.variant).length,
    fields: Object.fromEntries(Object.keys(population).map((name,i) => [name, withFields.filter(f => f[i]).length])),
    allFour: withFields.filter(f => f.every(Boolean)).length,
  };
  const certifications = loadSnapshots().filter(data => ['rxdj-2c88','qifb-fcj2'].includes(data.source.id)).map(data => {
    const server = data.source.id === 'qifb-fcj2';
    const classes = new Map<string, number>();
    const fields = server ? ['product_processor_socket_count','error_correcting_code','available_expansion_slots']
      : ['processor_name','system_memory_ram_gb','number_of_installed_storage_drives'];
    for (const r of data.rows) {
      const type = (server ? r.product_form_factor : r.type) ?? 'Unreported';
      classes.set(type, (classes.get(type) ?? 0) + 1);
    }
    return {
      id: data.source.id, publisher: data.source.publisher, license: data.source.license, updated: data.source.updated,
      records: data.rows.length, configurationIds: new Set(data.rows.map(r => r.pd_id)).size,
      byPublishedType: Object.fromEntries([...classes].sort()),
      fields: Object.fromEntries(fields.map(field => [field, data.rows.filter(r => r[field] !== undefined).length])),
    };
  });
  return { techapi, certifications, automaticJoins: 0 };
}
