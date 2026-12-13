import {registerAiDatasets,type AiDataset,type AiDatasetPolicy} from './testing-ai-datasets.ts';
import type {InsightPresentation,PresentationDataset} from './testing-insight-presentation.ts';

export function registerSnapshotChartMetrics(datasets:Record<string,PresentationDataset>) {
 return Object.fromEntries(Object.entries(datasets).map(([id,dataset])=>{
  if(!dataset.columns.spend||!dataset.columns.clicks||dataset.columns.cpc)return [id,dataset];
  const rows=dataset.rows.map(row=>{
   const {spend,clicks}=row;
   const cpc=typeof spend==='number'&&spend>=0&&typeof clicks==='number'&&clicks>0?spend/clicks:null;
   return {...row,cpc:cpc!==null&&Number.isFinite(cpc)?cpc:null};
  });
  return [id,{...dataset,columns:{...dataset.columns,cpc:dataset.columns.spend},rows}];
 }));
}

export function prepareOptionalChartEvidence(input:AiDataset[]|undefined,policy:AiDatasetPolicy,registered:Record<string,PresentationDataset>,presentations:InsightPresentation[]) {
 let datasets=registered;
 const rejected=new Set<string>();
 for(const candidate of Array.isArray(input)?input.slice(0,30):[]){
  try{datasets=registerAiDatasets([candidate],policy,datasets).datasets;}
  catch{
   if(typeof candidate?.id==='string'&&!Object.hasOwn(datasets,candidate.id))rejected.add(candidate.id);
  }
 }
 for(const presentation of presentations){
  presentation.blocks=presentation.blocks.filter(block=>!block.chart||!rejected.has(block.chart.dataset_ref));
  for(const block of presentation.blocks){
   if(block.dataset_refs)block.dataset_refs=block.dataset_refs.filter(ref=>!rejected.has(ref));
   const removed=new Set(block.charts?.filter(chart=>rejected.has(chart.spec.dataset_ref)).map(chart=>chart.id));
   if(!removed.size)continue;
   block.charts=block.charts?.filter(chart=>!removed.has(chart.id));
   block.html=block.html?.replace(/\bdata-insight-chart\s*=\s*(["'])(.*?)\1/g,(match,_quote,id)=>removed.has(id)?'':match);
  }
 }
 if(rejected.size)console.warn(JSON.stringify({event:'supplemental_charts_skipped',count:rejected.size}));
 return datasets;
}
