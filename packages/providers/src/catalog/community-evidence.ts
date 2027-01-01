import type { Location, RawListing } from '@pc-scout/core';
import { askingPrice } from '../transports/asking-price.js';

const states = new Set('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY PR'.split(' '));
const provinces = new Set('AB BC MB NB NL NS NT NU ON PE QC SK YT'.split(' '));

// Use coarse location tags only. A forum's region is not a seller's location.
export function postLocation(title: string): Location | undefined {
  const tag = title.toUpperCase().match(/^(?:\[(?:FS|WTS)\]\s*)?\[(USA?|CAN?|UK|GB)(?:[- ]([A-Z]{2}))?\]/);
  if (!tag || tag[1] === 'CA' && !tag[2]) return;
  const country = tag[1]!.startsWith('US') ? 'US' : tag[1]!.startsWith('CA') ? 'CA' : 'GB';
  const region = tag[2];
  if (!region) return { country };
  if (country === 'US' && states.has(region) || country === 'CA' && provinces.has(region)) return { country, region };
}

type Terms = Pick<RawListing, 'price' | 'currency' | 'shippingCost' | 'freeShipping' | 'localPickupOnly' | 'pickupTerms'>;

/** Keep a separate shipping quote only for an explicit, same-currency surcharge. */
export function askingTerms(text: string, region: string): Terms | undefined {
  const pickup = /\b(?:local(?: pick[- ]?up)? only|pick[- ]?up only)\b/i.test(text)
    && !/\b(?:not|never)\s+(?:local(?: pick[- ]?up)?|pick[- ]?up) only\b/i.test(text);
  const extra = text.match(/(?:\+|\bplus)\s*((?:USD|CAD|GBP|EUR|US\$|CA\$|C\$|[$£€])\s*\d+(?:\.\d{1,2})?)\s+(?:for )?shipping\b/i);
  const shipping = extra ? askingPrice(extra[1]!, region) : undefined;
  const price = askingPrice(extra ? text.replace(extra[0], '') : text, region);
  if (!price || extra && (!shipping || shipping.currency !== price.currency || pickup)) return;
  const included = /\b(?:free shipping|shipping included)\b|\d\s+shipped\b/i.test(text)
    && !/\b(?:no|not|without|excluding)\s+(?:free )?shipping\b|(?:\+|plus|buyer pays|excludes?)\s*(?:the\s*)?shipping\b|\bshipping (?:extra|not included)\b/i.test(text);
  if (included && (shipping || pickup)) return;
  return {
    price, currency: price.currency, shippingCost: shipping,
    freeShipping: included || undefined,
    localPickupOnly: pickup || undefined, pickupTerms: pickup ? 'Local pickup only' : undefined,
  };
}

// Retain bounded phrases instead of bodies, usernames, flair or contact details.
export function postEvidence(text: string): Partial<RawListing> {
  const fault = text.match(/\b(?:for parts(?: only)?|no (?:power(?! supply| adapter| cord| cable)|post|boot)|not working|untested|as[- ]is|does(?:n't| not) (?:power on|boot|post)|broken|faulty|defective)\b/i);
  const damageNotes = fault && !/\b(?:not|never|isn't|is not)\s*$/i.test(text.slice(0, fault.index)) ? fault[0] : undefined;
  const warrantyTerms = text.match(/\b(?:no warranty|warranty expired)\b/i)?.[0];
  const lot = text.match(/\b(?:lot of|sold as (?:one|a) lot|entire lot|for the lot|for both|for all (?:\d+|units|sticks|modules))\b/i);
  const counts = [...text.matchAll(/\blot of\s+(\d{1,5})\s+(?:units|systems|PCs|desktops|laptops|sticks|modules|drives|GPUs|CPUs|cards)\b/gi)];
  const count = counts.length === 1 ? Number(counts[0]![1]) : undefined;
  return {
    damageNotes, warrantyTerms, lotSize: count && count > 1 ? count : undefined,
    condition: damageNotes ? 'for parts' : undefined,
    isLot: lot ? true : undefined,
  };
}
