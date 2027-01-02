import { retailProfile } from '@pc-scout/providers';
import { loadSnapshots } from '../../energy/snapshot.js';

const makers = new Map([
  ['dell-us','DELL'], ['hp-us','HP'], ['lenovo-us','Lenovo'], ['framework-us','Framework'],
]);

export function manufacturer(source: string) {
  const profile = retailProfile(source);
  if (!makers.has(source) || !profile.routes.includes('merchant') || profile.region !== 'US' ||
      profile.currency !== 'USD') throw new Error('Unsupported manufacturer');
  return profile;
}

// Measure evidence gaps only. Neither an EPA number nor a model family can
// serve as an order code, point price, or proof of a configured machine.
export function computerReferences() {
  const book = loadSnapshots().find(s => s.source.id === 'rxdj-2c88')!;
  return [...makers].map(([source,brand]) => {
    const rows = book.rows.filter(r => r.brand_name === brand && r.markets.split(',').some(m => m.trim() === 'United States'));
    return { source, digest:book.source.dataSha256, certificationIds:rows.length,
      modelLabels:new Set(rows.map(r => r.model_number)).size,
      ram:rows.filter(r => r.system_memory_ram_gb).length,
      storage:rows.filter(r => r.number_of_installed_storage_drives).length,
      power:rows.filter(r => r.external_power_supply_rated_power_w || r.internal_power_supply_rated_power_w).length };
  });
}
