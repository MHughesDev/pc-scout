import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CatalogProduct } from '../src/components/CatalogProduct.js';
import { catalogFilters, catalogUrl } from '../src/lib/catalog.js';
import type { CatalogItem } from '../src/lib/catalog.js';

test('catalog defaults to the latest capture and only sends catalog filters', () => {
  assert.equal(catalogUrl(catalogFilters, 0), '/api/market/catalog?offset=0&order=price');
  const url = catalogUrl({ q: ' DDR5 2×16GB + ', category: 'ram', date: '2027-01-01',
    max: '459.99', order: 'name' }, 25);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(url.split('?')[1])), {
    offset: '25', order: 'name', q: 'DDR5 2×16GB +', category: 'ram', date: '2027-01-01', maxCents: '45999',
  });
});

const row: CatalogItem = {
  item: 'N82E16820225430', category: 'ram', brand: 'Patriot', mpn: 'PVV532G60C36AK',
  title: 'Patriot VIPER VENOM AMD 32GB…', specs: ['32GB (2x16GB)', 'DDR5-6000 CL36'],
  cents: 45999, url: 'https://www.newegg.com/p/N82E16820225430', history: [{ date: '2027-01-01', cents: 45999 }],
};
const render = (item: CatalogItem) => renderToStaticMarkup(createElement(CatalogProduct, { row: item, date: '2027-01-01' }));

test('catalog items show dated asks, exact part identity and accessible observation history', () => {
  const html = render(row);
  assert.match(html, /MPN PVV532G60C36AK/);
  assert.match(html, /32GB \(2x16GB\)/);
  assert.ok(html.includes('href="' + row.url + '"'));
  assert.match(html, /<b>\$459\.99<\/b>/);
  assert.match(html, /<summary>Price history \(1\)/);
  assert.match(html, /<li><time dateTime="2027-01-01">Jan 1, 2027<\/time> \$459\.99<\/li>/);
});

test('catalog rows never link to unrelated items or off-site destinations', () => {
  for (const url of [row.url + '1', 'https://example.org/p/' + row.item]) {
    assert.doesNotMatch(render({ ...row, url }), /href=/);
  }
});

test('a revision is scoped to the edition and cannot inject an arbitrary link', () => {
  const renderRevision = (revision:string) => renderToStaticMarkup(createElement(CatalogProduct,
    {row, date:'2027-01-01', revision}));
  assert.match(renderRevision('a'.repeat(64)), /Selected edition SHA-256 a{64}/);
  assert.match(renderRevision('https://untrusted.example/'), /SHA-256 unavailable/);
  assert.doesNotMatch(renderRevision('https://untrusted.example/'),/untrusted/);
});
