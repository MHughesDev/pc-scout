import {test} from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SignalResult,SignalPath } from '../src/components/SignalPath.js';

test('PC-126 the viewer highlights a blocked hop while leaving absent information unknown',()=>{
  const html = renderToStaticMarkup(React.createElement(SignalResult,{layout:{
    modes:[{screen:'A',width:1920,height:1080,hz:60}],
    hops:[{kind:'host',id:'USB source',screens:['A'],output:'USB-C'},
      {kind:'cables_adapters',id:'Cable',source:'<spec>',video:false,screens:['A'],input:'USB-C'}],
  }}));
  assert.match(html,/Limiting hop <b>Cable/);
  assert.match(html,/alternate mode/);
  assert.match(html,/Missing monitor/);
  assert.match(html,/&lt;spec&gt;/);
  assert.match(renderToStaticMarkup(React.createElement(SignalPath)),/Check layout/);
});
