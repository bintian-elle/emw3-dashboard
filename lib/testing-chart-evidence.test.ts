import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareOptionalChartEvidence,registerSnapshotChartMetrics} from './testing-chart-evidence.ts';
import type {AiDataset} from './testing-ai-datasets.ts';
import type {InsightPresentation} from './testing-insight-presentation.ts';

test('snapshot CPC is derived without changing registered evidence or dividing by zero',()=>{
 const source={ads:{id:'ads',xKey:'category',columns:{spend:'USD',clicks:'count'},rows:[{spend:9,clicks:3},{spend:2,clicks:0}]}};
 const result=registerSnapshotChartMetrics(source).ads;
 assert.equal(result.columns.cpc,'USD');
 assert.deepEqual(result.rows.map(row=>row.cpc),[3,null]);
 assert.equal(Object.hasOwn(source.ads.rows[0],'cpc'),false);
});

test('a local source drops the chart and its references but keeps the report text',()=>{
 const period={start:'2026-11-01',end:'2026-11-30'};
 const input:AiDataset={id:'ai.cpc',scope:'channel',columns:[{key:'cpc',unit:'USD'}],rows:[{
  category:'Ad A',period,entities:['test'],values:[{key:'cpc',value:2}],
  source:{channel:'reddit',reference:'file:///tmp/input.json',request:'spend/clicks',retrieved_at:'2026-12-01T12:00:00Z'},
 }]};
 const presentation={blocks:[{html:'<p>Test result</p><div data-insight-chart="cpc"></div>',dataset_refs:['ai.cpc','input'],charts:[{id:'cpc',spec:{dataset_ref:'ai.cpc'}}]}]} as InsightPresentation;
 assert.deepEqual(prepareOptionalChartEvidence([input],{periods:[period],scopes:['channel'],entities:[{channel:'reddit',id:'test',start:period.start}]},{},[presentation]),{});
 assert.deepEqual(presentation.blocks[0].dataset_refs,['input']);
 assert.deepEqual(presentation.blocks[0].charts,[]);
 assert.equal(presentation.blocks[0].html,'<p>Test result</p><div ></div>');
});
