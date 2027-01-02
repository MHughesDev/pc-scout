/** Serialized into the disposable same-origin test page, with no application hooks. */
export async function check() {
  const frame = document.querySelector('iframe');
  const one = selector => frame.contentDocument.querySelector(selector);
  const all = selector => [...frame.contentDocument.querySelectorAll(selector)];
  const until = async (description, read) => {
    for (let i = 0; i < 140; i++) {
      const value = read();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error(description + ' · ' + (one('[role="alert"]')?.textContent || 'missing expected content'));
  };
  const find = selector => until(selector, () => one(selector));
  const tab = async name => (await until(name, () => all('.top-nav button').find(b => b.textContent === name))).click();
  const setValue = (field, value) => {
    const win = frame.contentWindow;
    Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set.call(field, value);
    field.dispatchEvent(new win.Event('input', { bubbles: true }));
  };
  const done = result => fetch(location.pathname, { method: 'POST', body: result });
  try {
    await find('.market-product');
    setValue(await find('.market-controls input[type=search]'), 'CP2K16G60C36U5W');
    await until('single dated RAM result', () => all('.market-product').length === 1 &&
      one('.market-product').textContent.includes('$439.99'));
    one('.market-product').click();
    await until('daily prices', () => all('.market-week .market-days time').length >= 7);
    (await find('#catalog-toggle')).click();
    await find('.catalog-product');
    setValue(await find('#retail-catalog input[type=search]'), 'PVV532G60C36AK');
    await until('dated Newegg kit and direct item link', () => {
      const item = one('.catalog-product');
      return all('.catalog-product').length === 1 && item.textContent.includes('PVV532G60C36AK') &&
        item.querySelector('a')?.href === 'https://www.newegg.com/p/N82E16820225430' &&
        item.querySelector('time')?.dateTime === '2027-01-01' && item.querySelector('b')?.textContent === '$459.99';
    });
    one('.catalog-product details summary').click();
    await until('exact catalog revision', () => one('.catalog-product details[open]')?.textContent.includes('fe0e7820d89fee44'));
    one('.catalog-product .market-low summary').click();
    await until('exact model history', () => one('.catalog-product details[open] li')?.textContent.includes('$459.99'));
    (await find('#regional-toggle')).click();
    setValue(await find('#regional-prices input[type=search]'), 'FF4D532G6000HC30DC01');
    await until('regional title and dated kit prices', () => all('#regional-prices .market-product').length === 1 &&
      one('#regional-prices .market-product').textContent.includes('$489.99'));
    one('#regional-prices .market-product').click();
    await until('regional dates and ZIPs', () => all('#regional-prices .market-detail time').length === 32 &&
      all('#regional-prices .market-detail time').at(-1)?.dateTime === '2026-08-13' &&
      one('#regional-prices .market-detail').textContent.includes('63105'));
    (await find('#storage-toggle')).click();
    setValue(await find('#storage-history input[type=search]'), 'KF548C38BBK2-32');
    await until('storage kit and shipping-inclusive ask', () => all('#storage-history article').length === 1 &&
      one('#storage-history article').textContent.includes('$429.99'));
    one('#storage-history summary').click();
    await until('storage seller history', () => all('#storage-history details[open] li').length === 17);
    (await until('model price tab', () => all('button').find(b => b.textContent === 'Model price history'))).click();
    const panel = '[aria-labelledby="histories-heading"]';
    await until('dated model evidence', () => one(panel + ' .market-totals')?.textContent.includes('2,005') &&
      all(panel + ' tbody tr').length === 7);
    (await find(panel + ' .catalog-product button')).click();
    await until('multiple source dates for one group', () => {
      const dates = all(panel + ' .catalog-product time').map(t => t.dateTime);
      return dates.length > 1 && new Set(dates).size === dates.length && !one(panel + ' .catalog-product button');
    });
    await tab('Sources');
    await find('.source-entry');
    setValue(await find('.source-filters input'), 'littlebird-au');
    await until('direct trial cannot activate recurring collection', () => all('.source-entry').length === 1 &&
      one('.source-entry summary').textContent.includes('Little Bird Electronics') &&
      one('.source-entry summary').textContent.includes('Retail permission needed'));
    setValue(await find('.source-filters input'), 'gsa-auctions');
    await until('GSA setup', () => all('.source-entry').length === 1 &&
      one('.source-entry summary').textContent.includes('Check credentials'));
    one('.source-entry summary').click();
    await until('setting name', () => one('.source-entry[open]')?.textContent.includes('GSA_AUCTIONS_API_KEY'));
    await tab('Inventory');
    (await find('#surplus-history summary')).click();
    await find('#surplus-history tbody tr');
    setValue(await find('#surplus-history input[type=search]'), 'gsa-4-1-QSC-I-27-110-011');
    await until('December lot and original bid', () => {
      const row = one('#surplus-history tbody tr');
      return row?.textContent.includes('2026-12-30') && row.textContent.includes('$300.00') &&
        row.querySelector('a')?.href === 'https://www.gsaauctions.gov/auctions/preview/386386';
    });
    await tab('Benchmarks');
    await find('.bench-table tbody tr');
    await tab('Search');
    await find('.demo-banner');
    (await find('.us-launch')).click();
    const lookup = await find('.us-dialog[open] form');
    const term = lookup.querySelector('input[type=search]');
    const consent = lookup.querySelector('input[type=checkbox]');
    const send = lookup.querySelector('button[type=submit]');
    setValue(term, 'SSD');
    await until('US keyword accepted', () => !consent.disabled);
    if (!send.disabled || consent.checked) throw Error('US lookup preapproved');
    consent.click();
    await until('US consent', () => !send.disabled);
    setValue(term, 'DDR5');
    await until('consent reset', () => !consent.checked && send.disabled);
    consent.click();
    await until('US consent renewed', () => !send.disabled);
    lookup.requestSubmit();
    await until('US lookup blocked in fixtures', () => one('.us-dialog [role=alert]')?.textContent.includes('live mode'));
    one('.us-dialog header button').click();
    await until('US lookup dismissed', () => !one('.us-dialog'));
    (await find('.us-launch')).click();
    if ((await find('.us-dialog input[type=search]')).value) throw Error('US query survived close');
    one('.us-dialog header button').click();
    await until('US lookup cleared', () => !one('.us-dialog'));
    (await find('.saved-launch')).click();
    const form = await find('.saved-dialog[open] fieldset:enabled form.saved-form');
    setValue(form.elements.namedItem('name'), 'Smoke test');
    const first = await find('.saved-sources input');
    if (one('.saved-sources').textContent.includes('GSA Auctions')) throw Error('Bulk lots excluded but GSA offered');
    first.click();
    await until('ready to save', () => !form.querySelector('[type=submit]').disabled);
    if (form.elements.namedItem('enabled').checked) throw Error('Scheduling unexpectedly enabled');
    form.requestSubmit();
    const saved = await find('.saved-dialog article');
    if (!saved.textContent.includes('Smoke test') || !saved.textContent.includes('Paused')) throw Error('Unexpected schedule');
    saved.querySelector('summary').click();
    const enabled = await find('.saved-dialog article input[name=enabled]');
    enabled.click();
    enabled.form.requestSubmit();
    await until('persist alert rule', () => saved.textContent.includes('Alert rules saved.'));
    // Reopen the settings so the test checks a fresh server read.
    saved.querySelector('summary').click();
    await until('unmounted rules', () => !saved.querySelector('input[name=enabled]'));
    saved.querySelector('summary').click();
    if (!(await find('.saved-dialog article input[name=enabled]')).checked) throw Error('Rule lost on reload');
    const inbox = all('.saved-dialog summary').find(node => node.textContent.includes('Local alert inbox'));
    inbox.click();
    await until('local replay keeps manual and fixture results out', () =>
      one('.saved-dialog').textContent.includes('No alerts here yet.'));
    inbox.click();
    await tab('Data health');
    await until('no fixture pollution', () => all('.dh-metrics strong').length === 4 &&
      all('.dh-metrics strong').every(n => n.textContent === '0'));
    await until('separate public evidence', () => one('.dh table')?.textContent.includes('25,180') &&
      one('.dh table').textContent.includes('9,262') &&
      one('.dh table').textContent.includes('43,056') && one('.dh table').textContent.includes('24,017') &&
      one('.dh table').textContent.includes('7,999') && one('.dh table').textContent.includes('29,015'));
    all('.dh-tabs button').find(b => b.textContent === 'Provider matrix').click();
    (await find('.dh-matrix input[type=checkbox]')).click();
    await until('registered source matrix', () => all('.dh-matrix tbody tr').length >= 179);
    await until('no invented request measurements', () => one('.dh').textContent.includes('— of 0 instrumented attempts'));
    all('.dh-tabs button').find(b => b.textContent === 'Collection').click();
    await until('no invented growth', () => one('.dh').textContent.includes('Two sampled days needed'));
    await done('passed');
  } catch (error) {
    await done(error.message);
  }
}
