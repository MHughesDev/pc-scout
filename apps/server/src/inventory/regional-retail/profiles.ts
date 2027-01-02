import { retailProfile } from '@pc-scout/providers';

const candidates = new Map([
  ['canadacomputers', { tax: 'sales-tax', decimal: '.', product: /^\/(?:en|fr)\/[\w-]+\/\d+\/[\w-]+\.html$/ }],
  ['scan-uk', { tax: 'VAT', decimal: '.', product: /^\/products\/[\w-]+$/ }],
  ['mindfactory', { tax: 'VAT', decimal: ',', product: /^\/product_info\.php\/[\w.-]+_\d+\.html$/ }],
  ['scorptec', { tax: 'GST', decimal: '.', product: /^\/product\/[\w-]+\/[\w-]+\/\d+-[\w.-]+$/ }],
]);

export function regionalProfile(source: string) {
  const candidate = candidates.get(source);
  if (!candidate) throw new Error('Unsupported regional source');
  const profile = retailProfile(source);
  if (!profile.routes.includes('merchant') || profile.marketplace) throw new Error('Invalid regional profile');
  return { ...profile, ...candidate };
}
