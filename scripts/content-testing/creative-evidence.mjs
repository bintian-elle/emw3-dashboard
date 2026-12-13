import {readFile,realpath,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import sharp from 'sharp';

/** Register only cached source assets whose actual campaign references match this report. */
export async function collectCreativeEvidence({library,output,channel,campaigns}){
 if(!campaigns.length||channel==='overview')return [];
 let root,manifest;try{root=await realpath(library);manifest=JSON.parse(await readFile(path.join(root,'manifest.json'),'utf8'));}catch(error){if(error.code==='ENOENT')return [];throw error;}
 const prefix=channel.startsWith('google-')?'google-':channel==='social-media'?'social-':`${channel}-`,results=[];
 for(const [id,asset] of Object.entries(manifest.assets??{})){
  if(!id.startsWith(prefix)||!['image','video','youtube'].includes(asset.kind))continue;
  const references=[...new Set((asset.references??[]).map(item=>item.campaign).filter(name=>campaigns.includes(name)))];
  if(!references.length||!asset.image_paths?.length)continue;
  let source;try{source=await realpath(asset.image_paths[0]);}catch{continue;}
  if(!source.startsWith(root+path.sep))continue;
  const raw=await readFile(source),key=createHash('sha256').update(id).update(raw).digest('hex').slice(0,24),file=`${key}.webp`;
  const image=sharp(raw).rotate().resize({width:1600,height:1600,fit:'inside',withoutEnlargement:true}).webp({quality:88}),body=await image.toBuffer(),meta=await sharp(body).metadata();
  await writeFile(path.join(output,file),body,{mode:0o600});
  const name=typeof asset.name==='string'&&asset.name.trim()&&!/^YOUTUBE_VIDEO\s+\d+$/i.test(asset.name)?asset.name:'Creative';
  results.push({key,asset_id:id.slice(prefix.length),name:asset.kind==='video'||asset.kind==='youtube'?`${name} · video storyboard`:name,kind:'image',timestamp_seconds:null,width:meta.width,height:meta.height,file,sha256:createHash('sha256').update(body).digest('hex'),campaigns:references});
 }
 return results;
}

/** Resolve generated image references against the frozen, campaign-scoped evidence. */
export async function registerReportImages({presentations,frozen,output,media,fetchImage=fetch}){
 const context=frozen.visual_context;
 const snapshots=(frozen.tests??[]).map(test=>{
  const sources=new Set();
  function visit(value){
   if(typeof value==='string'){
    if(value.startsWith('https://'))sources.add(value);
    for(const match of value.matchAll(/<img\b[^>]*?\ssrc\s*=\s*(["'])(.*?)\1/gi))sources.add(match[2]);
   }else if(value&&typeof value==='object')Object.values(value).forEach(visit);
  }
  visit(test.dashboard);
  return [test.test_id,sources];
 });
 const allowedHosts=new Set(['tpc.googlesyndication.com','d3k81ch9hvuctc.cloudfront.net']);
 const attempts=new Map();
 async function capture(src){
  const url=new URL(src);
  if(url.protocol!=='https:'||url.port||url.username||url.password||url.search||url.hash||!allowedHosts.has(url.hostname))return;
  const campaigns=snapshots.filter(([name,sources])=>frozen.campaigns?.includes(name)&&sources.has(src)).map(([name])=>name);
  if(!campaigns.length)return;
  const response=await fetchImage(url,{redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!response.ok||!response.headers.get('content-type')?.startsWith('image/')||!response.body)return;
  const reader=response.body.getReader(),chunks=[];
  let bytes=0;
  try{
   for(;;){
    const {done,value}=await reader.read();
    if(done)break;
    bytes+=value.length;
    if(bytes>8_000_000)return;
    chunks.push(value);
   }
  }finally{await reader.cancel().catch(()=>{});}
  const body=await sharp(Buffer.concat(chunks),{limitInputPixels:25_000_000}).rotate().resize({width:1600,height:1600,fit:'inside',withoutEnlargement:true}).webp().toBuffer();
  const sha256=createHash('sha256').update(body).digest('hex'),key=sha256.slice(0,24),file=key+'.webp';
  const previous=media.get(key);
  if(previous&&previous.sha256!==sha256)return;
  const {width,height}=await sharp(body).metadata();
  const existing=context.media.find(item=>item.key===key);
  const item={...existing,key,asset_id:key,name:'Creative',kind:'image',timestamp_seconds:null,width,height,file,sha256,campaigns:[...new Set([...(existing?.campaigns??[]),...campaigns])]};
  await writeFile(path.join(output,file),body,{mode:0o600});
  if(existing)Object.assign(existing,item);else context.media.push(item);
  media.set(key,{key,mimeType:'image/webp',sha256,body,metadata:item});
  return item;
 }
 async function normalize(html,scope,block){
  if(!html)return html;
  const tags=[...html.matchAll(/<img\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi)];
  let result='',offset=0;
  for(const match of tags){
   const tag=match[0],src=tag.match(/\ssrc\s*=\s*(["'])(.*?)\1/i)?.[2];
   const key=src?.match(/^\/api\/testing\/presentation\/media\/([a-zA-Z0-9-]{1,100})(?:\?[^\s#]*)?$/)?.[1];
   let item=context.media.find(candidate=>key?candidate.key===key:!!src&&candidate.url===src);
   if(!item&&src&&!key&&(attempts.has(src)||attempts.size<12)){
    if(!attempts.has(src))attempts.set(src,capture(src).catch(()=>undefined));
    item=await attempts.get(src);
   }
   result+=html.slice(offset,match.index);
   if(item&&(scope==='channel'||item.campaigns.includes(scope))){
    if(block)block.media_keys=[...new Set([...(block.media_keys??[]),item.key])];
    result+=tag.replace(/\ssrc\s*=\s*(["'])(.*?)\1/i,` src="/api/testing/presentation/media/${item.key}"`);
   }
   offset=match.index+tag.length;
  }
  return result+html.slice(offset);
 }
 for(const {presentation,campaigns} of presentations){
  if(presentation.summary_html)presentation.summary_html=await normalize(presentation.summary_html,'channel');
  for(const campaign of campaigns??[])if(campaign.summary_html)campaign.summary_html=await normalize(campaign.summary_html,campaign.test_id);
  for(const block of presentation.blocks)if(block.html)block.html=await normalize(block.html,block.scope,block);
 }
}
