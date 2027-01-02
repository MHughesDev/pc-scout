import { test } from 'node:test';
import assert from 'node:assert/strict';
import { capacityBytes,driveBook } from '../src/storage-models/configurations.js';
test('PC-125 nominal capacities retain their unit basis and reconcile across all pages', () => {
  assert.equal(capacityBytes('1 TB'),'1000000000000');
  assert.equal(capacityBytes('1 TiB'),'1099511627776');
  assert.equal(capacityBytes('0.5 TB'),capacityBytes('500 GB'));
  assert.equal(capacityBytes('0.1 GiB'),null);
  const {summary,find} = driveBook();
  assert.deepEqual([summary.groups,summary.multiSize,summary.reports],[7999,420,229467]);
  const q = {kind:'NVMe' as const,maker:'Samsung',model:'SSD 970 EVO Plus'};
  assert.equal(find(q).group,null);
  assert.equal(find(q).sizes.length,4);
  assert.equal(find({...q,size:'500 GB'}).group?.reports,1213);
  assert.equal(find({...q,size:'500 GiB'}).group,null);
  assert.equal(find({...q,kind:'SSD',size:'500 GB'}).group,null);
});

import { driveFit, type Drive, type Mount } from '../src/storage-models/configurations.js';
import { validAttributeFilters } from '@pc-scout/core';
const disk:Drive = { id:'drive',kind:'storage',protocol:'SATA',bay:'2.5',size:'500 GB',logicalBytes:512,physicalBytes:4096,watts:6 };
const mount:Mount = { id:'bay',bay:'2.5',protocols:['SATA'],sectors:[512],watts:6 };
test('PC-125 internal protocol, sector format, size and power are independent constraints', () => {
  assert.equal(driveFit(disk,mount).status,'compatible');
  assert.equal(driveFit({...disk,protocol:'SAS'},mount).status,'incompatible');
  assert.equal(driveFit({...disk,physicalBytes:undefined},mount).status,'unknown');
  assert.equal(driveFit({...disk,disputed:['protocol']},mount).status,'unknown');
  assert.equal(driveFit(disk,{...mount,watts:5}).status,'incompatible');
  assert.ok(validAttributeFilters('storage',{'storage.binaryGiB':500,'storage.physicalSectorBytes':4096}));
});
test('PC-125 bridge cannot supply inner protocol and disc readers need separate write evidence', () => {
  const m={...mount,bridges:['USB']};
  const ext:Drive = {...disk,kind:'external_storage',bridge:'USB'};
  assert.equal(driveFit(ext,m).status,'compatible');
  assert.equal(driveFit({...ext,protocol:'SAS'},m).status,'incompatible');
  assert.equal(driveFit(ext,mount).status,'unknown');
  const dvd:Drive = {...disk,kind:'optical_drive',read:['DVD'],write:['CD']};
  assert.equal(driveFit(dvd,{...m,medium:{action:'write',name:'DVD'}}).status,'incompatible');
  assert.equal(driveFit(dvd,{...m,medium:{action:'read',name:'DVD'}}).status,'compatible');
  assert.equal(driveFit({...dvd,read:undefined},{...m,medium:{action:'read',name:'DVD'}}).status,'unknown');
  assert.ok(validAttributeFilters('external_storage',{'external_storage.enclosureOnly':false}));
  assert.ok(validAttributeFilters('optical_drive',{'optical_drive.readMedia':'DVD'}));
});

import { configuration } from '../src/storage-models/configurations.js';
test('PC-125 an enclosure holds no drive and mixed placements preserve separate capacities', () => {
  const item = { drive:disk, mount };
  const empty = configuration({ form:'empty-enclosure',enclosure:{bays:2},placements:[] });
  assert.ok(empty.enclosureOnly);
  assert.deepEqual(empty.drives,[]);
  assert.throws(()=>configuration({form:'empty-enclosure',placements:[item]}));
  assert.throws(()=>configuration({form:'mixed-system',placements:[item,item]}));
  assert.equal(configuration({form:'bundle',placements:[item]}).status,'unknown');
  assert.equal(configuration({form:'bare-drive',placements:[item]}).status,'compatible');
  const second = { drive:{...disk,id:'b',size:'1 TiB',protocol:'NVMe'},mount:{...mount,id:'slot2',protocols:['NVMe']} };
  const mixed = configuration({ form:'mixed-system',placements:[item,second] });
  assert.deepEqual(mixed.drives.map(d=>d.nominalBytes),['500000000000','1099511627776']);
});

import { normalizeListing } from '@pc-scout/core';
import { conflicts,identityOf } from '../src/inventory/identity.js';
test('PC-125 an enclosure and a populated external drive sharing a seller barcode do not link', () => {
  const part = (empty:boolean) => identityOf(normalizeListing({externalId:'1',url:'https://example.org/d',
    title:'External drive',category:'external_storage',price:99,identifiers:{upc:'036000291452'},
    structured:{'external_storage.enclosureOnly':empty}},
    {provider:{id:'test',name:'Test',tier:'T1',region:'US'},kind:'part'})!);
  assert.equal(conflicts(part(false),part(false)),false);
  assert.equal(conflicts(part(false),part(true)),true);
});
