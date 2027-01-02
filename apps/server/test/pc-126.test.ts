import test from 'node:test';
import assert from 'node:assert/strict';
import { panelEvidence } from '../src/energy/panel-evidence.js';
test('PC-126 overlapping EPA dimensions and EDID codes never link products', () => {
  const {edid,epa,linkedProducts}=panelEvidence();
  assert.equal(linkedProducts,0);
  assert.equal(edid.groups,29015);
  assert.equal(edid.consistent+edid.unresolved,22048);
  assert.ok(edid.unresolved>=1249);
  assert.equal(epa.records,3027);
  assert.ok(epa.multipleGroups>0 && epa.multipleGroups<=epa.sharedShape && epa.sharedShape<=epa.comparable);
});

import { displayPath,validAttributeFilters,type DisplayHop } from '@pc-scout/core';
const a={screen:'A',width:1920,height:1080,hz:144},b={...a,screen:'B',hz:60};
const hop=(id:string,kind:DisplayHop['kind'],input:string,output:string,screens=[a,b]):DisplayHop=>({
  id,kind,input,output,source:'illustrative fixture',screens:screens.map(s=>s.screen),video:true,altMode:true,
  options:[{modes:screens,dataGbps:5,chargingW:65}],exhaustive:true,
});
const host=hop('pc','host','','USB-C'),dock=hop('dock','docking_station','USB-C','DP'),
  kvm=hop('switch','kvm','DP','DP'),cable=hop('adapter','cables_adapters','DP','HDMI',[a]),
  ma=hop('left','monitor','HDMI','',[a]),mb=hop('right','monitor','DP','',[b]);
const check=(adapter=cable,station=dock,sw=kvm,left=ma)=>displayPath({modes:[a,b],hops:[host,station,sw,adapter,left,mb],
  usb:{through:'dock',gbps:5},power:{through:'dock',watts:65}});
test('PC-126 every hop needs sourced simultaneous support and correct direction', () => {
  assert.equal(check().status,'compatible');
  for (const [field,item] of [['direction','cables_adapters'],['altMode','docking_station'],['videoSupported','kvm']] as const) {
    assert.ok(validAttributeFilters(item,{[item+'.'+field]:field==='direction'?'DP to HDMI':true}));
  }
  assert.ok(validAttributeFilters('monitor',{'display.videoSupported':true}));
  assert.equal(check({...cable,video:false}).limitingHop,'adapter');
  assert.equal(check({...cable,video:false}).status,'incompatible');
  assert.equal(check({...cable,input:'HDMI',output:'DP'}).status,'incompatible');
  assert.equal(check({...cable,source:undefined}).status,'unknown');
  assert.equal(check(cable,{...dock,altMode:undefined}).status,'unknown');
  assert.equal(check(cable,{...dock,altMode:false}).status,'incompatible');
  assert.equal(check(cable,dock,{...kvm,options:[{modes:[a]},{modes:[b]}]}).status,'incompatible');
  assert.equal(check(cable,dock,{...kvm,contested:true}).status,'unknown');
  assert.equal(check(cable,dock,kvm,{...ma,options:[{modes:[{...a,hz:60}]}]}).status,'incompatible');
  assert.equal(check(cable,dock,kvm,{...ma,options:undefined}).status,'unknown');
});
test('PC-126 cannot combine charging and USB maxima across modes or omit a monitor',()=>{
  const offers=[{modes:[a,b],dataGbps:5,chargingW:30},{modes:[a,b],dataGbps:1,chargingW:65}];
  assert.equal(check(cable,{...dock,options:offers}).status,'incompatible');
  assert.equal(check(cable,{...dock,options:[{modes:[a,b]}]}).status,'unknown');
  assert.equal(displayPath({modes:[a,b],hops:[host,dock,kvm,mb]}).status,'unknown');
  assert.throws(()=>displayPath({modes:[a,a],hops:[host]}));
});
test('PC-126 rejects malformed capabilities and charging routed through a disconnected branch',()=>{
  assert.throws(()=>check({...cable,source:{} as string}));
  assert.throws(()=>displayPath({modes:[a,b],hops:[host,dock,kvm,cable,ma,mb],power:{through:'right',watts:5}}));
});
