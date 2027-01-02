import { configurationRoles } from '@pc-scout/core';
import type { Ledger } from '../../inventory/ledger.js';

type History = ReturnType<Ledger['history']>['items'];

/** Supply a single offer timeline from ledger.history(). A page starts with a
 * baseline, never an inferred upgrade from the preceding, unread page. */
export function configurationHistory(items: History) {
  if (items.length > 100 || new Set(items.map(item => item.offerId)).size > 1 ||
      new Set(items.map(item => item.observationId)).size !== items.length) throw new Error('Invalid configuration history');
  const ordered = [...items].sort((a,b) => a.observedMs - b.observedMs || a.observationId - b.observationId);
  return ordered.map(({ data, observationId, observedMs }, index) => {
    if (data.specs.kind !== 'pc') throw new Error('Not a system observation');
    const old = ordered[index - 1]?.data.specs;
    const changedSystem = !!old && (old.kind !== 'pc' || old.systemType !== data.specs.systemType ||
      old.brand !== data.specs.brand || old.modelLine !== data.specs.modelLine);
    const before = old?.kind === 'pc' && !changedSystem ? old.configuration : undefined;
    const after = data.specs.configuration;
    const changes = configurationRoles.flatMap(role => {
      const prior = before?.[role], current = after?.[role];
      if (JSON.stringify(prior) === JSON.stringify(current)) return [];
      const reason = !before ? 'baseline' : !current ? 'unreported' :
        current.state === 'absent' ? 'reported_absent' : current.state !== 'configured' ? current.state :
        prior?.state !== 'configured' ? 'reported_installed' :
        JSON.stringify(prior.installed) !== JSON.stringify(current.installed) ? 'reported_replacement' : 'evidence_changed';
      return [{ role, reason, prior: prior ?? null, current: current ?? null }];
    });
    return { observationId, observedMs, type: data.specs.systemType ?? null, changedSystem,
      condition: data.condition ?? null, faults: data.specs.faults ?? [], changes };
  });
}
