import React from 'react';
import { configurationRoles, type ComponentRole, type Listing } from '@pc-scout/core';

const names: Record<ComponentRole, string> = {
  cpu: 'CPU', integratedGpu: 'Integrated graphics', discreteGpu: 'Discrete graphics',
  memory: 'Memory', storage: 'Storage', motherboard: 'Board', psu: 'Power supply', display: 'Display',
};

export function SystemConfiguration({ listing }: { listing: Listing }) {
  const specs = listing.specs;
  if (specs.kind !== 'pc' || !specs.configuration) return null;
  const configuration = specs.configuration;
  return <details className="other-offers">
    <summary>System configuration</summary>
    <p>Reported for this system. Options may cost extra or be unavailable.</p>
    <dl>{configurationRoles.map(role => {
      const item = configuration[role];
      return <div key={role}>
        <dt>{names[role]}</dt>
        <dd>{item?.state === 'configured' ? item.installed.join(' + ') : item?.state ?? 'unknown'}
          {item?.options.length ? <span> · Optional {item.options.join(' or ')}</span> : null}
          {item?.source && <small> ({item.source})</small>}
        </dd>
      </div>;
    })}</dl>
  </details>;
}
