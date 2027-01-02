import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Report } from '../src/components/HardwareEvidence.js';
import { assessCompatibility } from '@pc-scout/core';

test('PC-84 displays reviewed provenance, conflict and missing host requirements', () => {
  const report = assessCompatibility('memory',[{ field:'memory.ecc',value:false,verifiedMs:10,
    source:'https://example.org/spec',license:'generated',confidence:1,conflict:true,
    review:{decision:2,edition:'Example 1',section:'<row>',unit:'',qualifier:'P1'} }]);
  const html = renderToStaticMarkup(React.createElement(Report,{report}));
  assert.match(html,/Selected #2/);
  assert.match(html,/&lt;row&gt;/);
  assert.match(html,/Conflicting/);
  assert.match(html,/Missing · motherboard.ecc/);
});
