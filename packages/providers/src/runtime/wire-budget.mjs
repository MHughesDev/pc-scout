// Native ESM is also used by the standalone weekly publication command.
const channels = ['interactive', 'scheduled', 'publication'];
const label = value => typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,79}$/.test(value);

export function wireIdentity(channel, provider, url) {
  const target = new URL(url);
  if (!channels.includes(channel) || !label(provider) || target.protocol !== 'https:' ||
      target.username || target.password || target.port || target.hostname.endsWith('.')) {
    throw Error('Unknown request scope');
  }
  return { channel, provider, host: target.hostname };
}

// An explicit route maps a logical provider and HTTPS authority to a local
// grant label. Neither credentials nor query strings participate in the key.
export function checkedPolicy(policy) {
  const { routes, limits } = policy;
  const caps = ['global', 'provider', 'host', 'grant'];
  if (!Array.isArray(routes) || !routes.length || routes.length > 4096 ||
      !caps.every(key => Number.isSafeInteger(limits?.[key]) && limits[key] > 0 && limits[key] <= 10000)) {
    throw Error('Invalid hourly request policy');
  }
  const seen = new Set();
  const rules = routes.map(({ provider, host, grant, channels: enabled }) => {
    const key = provider + ':' + host;
    if (!label(provider) || !label(grant) || typeof host !== 'string' || host.length > 253 ||
        !/^[a-z0-9.-]+$/.test(host) || seen.has(key) ||
        !Array.isArray(enabled) || !enabled.length || !enabled.every(channel => channels.includes(channel)) ||
        wireIdentity(enabled[0], provider, 'https://' + host).host !== host) throw Error('Invalid request route');
    seen.add(key);
    return { provider, host, grant, channels: [...new Set(enabled)] };
  });
  return { routes: rules, limits: Object.fromEntries(caps.map(key => [key, limits[key]])) };
}

export function grantFor(policy, identity) {
  return policy.routes.find(route => route.provider === identity.provider && route.host === identity.host &&
    route.channels.includes(identity.channel))?.grant;
}
