import assert from 'node:assert/strict';
import test from 'node:test';
import { digest, displayParts, summarizeDisplays } from '../src/energy/display-build.js';
import { checkedDisplayFile, loadDisplays } from '../src/energy/display-snapshot.js';

const header = '| MFG | Model | Name | Res | Inch | Made | ID |\n|---|---|---|---|---|---|---|\n';
const row = '| Test | XYZ0001 | private|name | 1920x1080 | 23.5 | 2020 | [A123456789BC](<private>) |\n';

test('display table parser reads both directions and publishes no name, probe link or opaque identifier', () => {
  const input = { analog: header, digital: header + row + row.replace('9BC', '9BD').replace('2020', '2019') };
  const result = summarizeDisplays(input);
  assert.deepEqual(result.panels, [['XYZ0001', 'Test', 'digital', '1920x1080', 23.5, 2, 2, 2019, 2020]]);
  assert.doesNotMatch(Buffer.concat(displayParts(result.panels)).toString(), /private|name|A123456789/);
  assert.throws(() => summarizeDisplays({ ...input, analog: header + row }));
  assert.throws(() => summarizeDisplays({ ...input, analog: 'malformed' }));
});

test('malformed model IDs are excluded, invalid fields stay unknown and analog and digital remain separate', () => {
  const bad = row.replace('9BC', '9BA').replace('1920x1080', '0x85').replace('23.5', '1...').replace('2020', '2114');
  const result = summarizeDisplays({ analog: header + bad, digital: header + row
    + row.replace('9BC', '9BB').replace('XYZ0001', 'XY_0001') });
  assert.deepEqual(result.losses, { invalidCode: 1, invalidResolution: 1, invalidInches: 1, invalidYear: 1 });
  assert.equal(result.panels.length, 2);
  assert.deepEqual(result.panels[1], ['XYZ0001', 'Test', 'analog', null, null, 1, 0, null, null]);
});

test('the reviewed display aggregate replays every partition without retaining source links or names', () => {
  const { rows, release } = loadDisplays();
  assert.deepEqual(displayParts(rows).map(digest), release.parts);
  assert.equal(rows.reduce((n, r) => n + r[5], 0), 49599);
  assert.equal(new Set(rows.map(r => r[0])).size, 22048);
  assert.deepEqual(release.losses, { invalidCode: 28, invalidResolution: 9, invalidInches: 6, invalidYear: 69 });
  assert.equal(rows.every(r => r.length === 9 && /^[A-Z]{3}[A-F0-9]{4}$/.test(r[0])), true);
  assert.doesNotMatch(JSON.stringify(rows), /https?:|\b[A-F0-9]{12}\b/);
  assert.throws(() => checkedDisplayFile(Buffer.from('altered'), release.parts[0]!));
});
