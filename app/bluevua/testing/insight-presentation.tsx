'use client';
import {createContext,useContext,useState,useRef,useEffect,type ReactNode} from 'react';
import Image from 'next/image';
import {createPortal} from 'react-dom';
import DOMPurify from 'dompurify';
import {usePathname,useSearchParams} from 'next/navigation';
import {useSiteLanguage} from '@/components/application/dashboard/site-language-provider';
import {previewReportForPath} from '@/lib/testing-prompt-preview';
import {resolveTestingPeriod,testingLatestCompleteDate} from '@/lib/testing-period';
import {comparisonRange} from '@/lib/testing-comparison';
import type {IntegratedReportBundle} from '@/lib/testing-integrated-reports.server';
import {Sparkles,ExternalLink} from 'lucide-react';
import {ResponsiveContainer,LineChart,Line,AreaChart,Area,BarChart,Bar,ComposedChart,XAxis,YAxis,Tooltip,CartesianGrid,Legend,PieChart,Pie,Cell,ScatterChart,Scatter,ReferenceLine,RadarChart,Radar,PolarGrid,PolarAngleAxis,PolarRadiusAxis,FunnelChart,Funnel,LabelList,Treemap} from 'recharts';
import {insightPresentationGroups,presentationDocumentHtml,presentationUnit} from '@/lib/testing-insight-presentation';
import type {PmaxReadableReport,PresentationBlock,PresentationDataset,PresentationChart} from '@/lib/testing-insight-presentation';
import {InsightMarkdown} from './insight-assets';
import styles from './insight-presentation.module.css';
import {useMatchedReport} from './use-matched-report';
import {ComparisonValueDelta} from './testing-comparison';
import {testingAnalysisTitle} from '@/lib/testing-analysis-title';
const Context=createContext<PmaxReadableReport|null>(null);
export function PmaxPresentationProvider({report,children}:{report:PmaxReadableReport|null;children:ReactNode}){return <Context.Provider value={report}>{children}</Context.Provider>;}
const IntegratedContext=createContext<IntegratedReportBundle|null>(null);
export function IntegratedPresentationProvider({bundle,children}:{bundle:IntegratedReportBundle|null;children:ReactNode}){return <IntegratedContext.Provider value={bundle}>{children}</IntegratedContext.Provider>;}
type LifetimeReportPair={en:PmaxReadableReport;zh:PmaxReadableReport};
const ConcludedPresentationContext=createContext<LifetimeReportPair|null>(null);
export function ConcludedPresentationProvider({reports,children}:{reports:LifetimeReportPair|null;children:ReactNode}){
 return <ConcludedPresentationContext.Provider value={reports}>{children}</ConcludedPresentationContext.Provider>;
}
export function useConcludedPresentation(language:string){
 return useContext(ConcludedPresentationContext)?.[language==='zh'?'zh':'en']??null;
}
const RedditLifetimeContext=createContext<LifetimeReportPair|null>(null);
export function RedditLifetimePresentationProvider({reports,children}:{reports:LifetimeReportPair|null;children:ReactNode}){return <RedditLifetimeContext.Provider value={reports}>{children}</RedditLifetimeContext.Provider>;}
const SocialLifetimeContext=createContext<LifetimeReportPair|null>(null);
export function SocialLifetimePresentationProvider({reports,children}:{reports:LifetimeReportPair|null;children:ReactNode}){return <SocialLifetimeContext.Provider value={reports}>{children}</SocialLifetimeContext.Provider>;}
export function usePmaxPresentation(){
 const old=useContext(Context),bundle=useContext(IntegratedContext),pathname=usePathname(),query=useSearchParams(),{language}=useSiteLanguage();
 const redditLifetime=useContext(RedditLifetimeContext),socialLifetime=useContext(SocialLifetimeContext);
 const scope=previewReportForPath(pathname),preset=query.get('period'),latest=testingLatestCompleteDate();
 const selected=resolveTestingPeriod(latest,{preset:preset==='custom'?'custom':(preset??'lastWeek') as 'lastWeek',start:query.get('start')??undefined,end:query.get('end')??undefined});
 const socialLifetimeSelected=scope==='social-media'&&(!preset||preset==='lifetime');
 const matched=useMatchedReport(scope,selected.start,selected.end,language,!!scope&&!query.get('history')&&!socialLifetimeSelected&&!(scope==='reddit'&&(!preset||preset==='sinceSep24')));
 if(query.get('history'))return null;
 if(scope==='social-media'){
  if(!socialLifetimeSelected)return matched.report;
  const lang=language==='zh'?'zh':'en';
  const report=(socialLifetime??bundle?.reports['social-lifetime']??bundle?.reports['social-media'])?.[lang];
  return report?.scope==='lifetime'?report:null;
 }
 if(matched.report)return matched.report;
 if(scope==='reddit'&&(!preset||preset==='sinceSep24')){
  return (redditLifetime??bundle?.reports['reddit-lifetime'])?.[language==='zh'?'zh':'en']??null;
 }
 if(!bundle)return language==='zh'?old:null;
 if(!scope)return null;
 const report=bundle.reports[scope]?.[language==='zh'?'zh':'en'];if(!report)return null;
 if(report.scope!=='lifetime'){const expected=resolveTestingPeriod(testingLatestCompleteDate(),{preset:preset==='custom'?'custom':'lastWeek',start:query.get('start')??undefined,end:query.get('end')??undefined});if(preset&&preset!=='lastWeek'&&preset!=='custom'||expected.start!==report.period.start||expected.end!==report.period.end)return null;if(query.get('compare')&&query.get('compare')!=='previousPeriod'){const comparison=comparisonRange(expected,query.get('compare')!,testingLatestCompleteDate(),{start:query.get('compareStart')??expected.start,end:query.get('compareEnd')??expected.end});if(comparison.start!==report.comparison.start||comparison.end!==report.comparison.end)return null;}}
 return report;
}

const markerLabel=(label:string)=>label.replace(/^[①②③④⑤⑥⑦⑧⑨⑩]\s*|^\d+[.、)]\s*/, '');
const palette=['var(--insight-series-1,#2563eb)','var(--insight-series-2,#059669)','#d97706','#6366f1','#0891b2','#dc2626'];
const names:Record<string,string>={spend:'Spend',revenue:'Revenue',orders:'Orders',clicks:'Clicks',roas:'ROAS',cpa:'CPA',cvr:'CVR',cpc:'CPC',ctr:'CTR',impressions:'Impressions'};
function format(value:number,unit:string){if(unit==='USD')return new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:2}).format(value);if(unit==='fraction')return `${(value*100).toFixed(1)}%`;if(unit==='ratio')return `${value.toFixed(2)}×`;return new Intl.NumberFormat('en-US',{maximumFractionDigits:2}).format(value);}
function Chart({spec,dataset}:{spec:PresentationChart;dataset:PresentationDataset}){
 const [hidden,setHidden]=useState<string[]>([]);
 const data=dataset.rows,keys=spec.y_keys,unit=dataset.columns[keys[0]],short=(s:string)=>/^\d{4}-\d{2}-\d{2}$/.test(s)?s.slice(5).replace('-','/'):s.length>24?s.slice(0,22)+'…':s;
 const tooltipStyle={background:'var(--nova-surface,#fff)',border:'1px solid var(--nova-border,#e4e4e7)',borderRadius:8,color:'var(--nova-foreground,#20242a)'};
 const axes=<><CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--nova-border,#e4e4e7)"/><XAxis tick={{fill:'var(--nova-muted,#707680)'}} dataKey={spec.x_key} tickFormatter={short} tickLine={false} axisLine={false} minTickGap={12}/><YAxis tick={{fill:'var(--nova-muted,#707680)'}} yAxisId="left" tickFormatter={v=>format(Number(v),unit)} tickLine={false} axisLine={false} width={64}/><Tooltip cursor={spec.chart_type==='column'||spec.chart_type==='composed'?false:{stroke:'var(--nova-border,#e4e4e7)',strokeDasharray:'3 3'}} contentStyle={tooltipStyle} formatter={(value,name)=>[format(Number(value),dataset.columns[String(name)]||unit),dataset.labels?.[String(name)]||names[String(name)]||String(name)]}/><Legend formatter={label=>dataset.labels?.[label]||names[label]||label}/>{spec.annotations.map((note,i)=><ReferenceLine key={i} yAxisId="left" x={note.category} stroke="#d97706" strokeDasharray="3 3" label={{value:note.label,position:'insideTop',fill:'var(--insight-note,#a16207)',fontSize:11}}/>)}</>;
 const margin={top:25,right:16,left:4,bottom:4};let chart:ReactNode;
 if(spec.chart_type==='pie')chart=<PieChart><Tooltip formatter={value=>format(Number(value),unit)}/><Legend/><Pie data={data} nameKey={spec.x_key} dataKey={keys[0]} innerRadius="48%" outerRadius="78%" isAnimationActive={false}>{data.map((_,i)=><Cell key={i} fill={palette[i%palette.length]}/>)}</Pie></PieChart>;
 else if(spec.chart_type==='scatter')chart=<ScatterChart margin={margin}><CartesianGrid strokeDasharray="3 3"/><XAxis tick={{fill:'var(--nova-muted,#707680)'}} type="number" dataKey={keys[0]} name={names[keys[0]]} tickFormatter={v=>format(Number(v),dataset.columns[keys[0]])}/><YAxis tick={{fill:'var(--nova-muted,#707680)'}} type="number" dataKey={keys[1]||keys[0]} name={names[keys[1]||keys[0]]} tickFormatter={v=>format(Number(v),dataset.columns[keys[1]||keys[0]])}/><Tooltip cursor={{strokeDasharray:'3 3'}}/><Scatter data={data} fill={palette[1]} isAnimationActive={false}/></ScatterChart>;
 else if(spec.chart_type==='radar')chart=<RadarChart data={data}><PolarGrid/><PolarAngleAxis dataKey={spec.x_key}/><PolarRadiusAxis/>{keys.map((key,i)=><Radar hide={hidden.includes(key)} key={key} dataKey={key} name={dataset.labels?.[key]||names[key]||key} stroke={palette[i]} fill={palette[i]} fillOpacity={.15} isAnimationActive={false}/>)}<Tooltip/><Legend/></RadarChart>;
 else if(spec.chart_type==='funnel')chart=<FunnelChart><Tooltip/><Funnel data={data} dataKey={keys[0]} nameKey={spec.x_key} isAnimationActive={false}><LabelList dataKey={spec.x_key} position="right"/>{data.map((_,i)=><Cell key={i} fill={palette[i%palette.length]}/>)}</Funnel></FunnelChart>;
 else if(spec.chart_type==='treemap')chart=<Treemap data={data} dataKey={keys[0]} nameKey={spec.x_key} stroke="var(--nova-surface,#fff)" fill={palette[1]} isAnimationActive={false}><Tooltip/></Treemap>;
 else if(spec.chart_type==='line')chart=<LineChart data={data} margin={margin}>{axes}{keys.map((key,i)=><Line hide={hidden.includes(key)} key={key} yAxisId="left" type="linear" dataKey={key} stroke={palette[i%palette.length]} strokeWidth={2.5} connectNulls={false} dot={{r:3}} isAnimationActive={false}/>)}</LineChart>;
 else if(spec.chart_type==='area')chart=<AreaChart data={data} margin={margin}>{axes}{keys.map((key,i)=><Area hide={hidden.includes(key)} key={key} yAxisId="left" type="linear" dataKey={key} stroke={palette[i%palette.length]} fill={palette[i%palette.length]} fillOpacity={.12} connectNulls={false} isAnimationActive={false}/>)}</AreaChart>;
 else if(spec.chart_type==='composed')chart=<ComposedChart data={data} margin={margin}>{axes}<YAxis tick={{fill:'var(--nova-muted,#707680)'}} yAxisId="right" allowDecimals={dataset.columns[keys[1]]!=='orders'} orientation="right" tickFormatter={v=>format(Number(v),dataset.columns[keys[1]||keys[0]])} tickLine={false} axisLine={false}/>{keys.map((key,i)=>i===0?<Bar hide={hidden.includes(key)} key={key} yAxisId="left" dataKey={key} fill={palette[0]} radius={[4,4,0,0]} isAnimationActive={false}/>:<Line hide={hidden.includes(key)} key={key} yAxisId={presentationUnit(dataset.columns[key])===presentationUnit(unit)?'left':'right'} dataKey={key} stroke={palette[i%palette.length]} strokeWidth={2.5} isAnimationActive={false}/>)}</ComposedChart>;
 else chart=<BarChart data={data} margin={margin} layout={spec.chart_type==='bar'?'vertical':'horizontal'}>{spec.chart_type==='bar'?<><CartesianGrid strokeDasharray="3 3" horizontal={false}/><XAxis tick={{fill:'var(--nova-muted,#707680)'}} type="number" xAxisId={0} tickFormatter={v=>format(Number(v),unit)}/><YAxis tick={{fill:'var(--nova-muted,#707680)'}} type="category" yAxisId="left" dataKey={spec.x_key} width={145} tickFormatter={short} tickLine={false} axisLine={false}/><Tooltip axisId="left" cursor={false} contentStyle={tooltipStyle} formatter={(value,name)=>[format(Number(value),dataset.columns[String(name)]||unit),dataset.labels?.[String(name)]||names[String(name)]||String(name)]}/><Legend formatter={label=>dataset.labels?.[label]||names[label]||label}/></>:axes}{keys.map((key,i)=><Bar hide={hidden.includes(key)} key={key} yAxisId="left" dataKey={key} fill={palette[i%palette.length]} radius={spec.chart_type==='bar'?[0,4,4,0]:[4,4,0,0]} maxBarSize={48} isAnimationActive={false}/>)}</BarChart>;
 return <div className={styles.chart} role="group" aria-label={`数据图表：${keys.map(key=>dataset.labels?.[key]||names[key]||key).join(' / ')}`}><div style={{display:'flex',gap:8,flexWrap:'wrap',marginBottom:8}}>{keys.length>1&&keys.map((key,i)=><button key={key} type="button" aria-pressed={!hidden.includes(key)} onClick={()=>setHidden(previous=>previous.includes(key)?previous.filter(k=>k!==key):[...previous,key])} style={{border:'1px solid currentColor',borderRadius:5,padding:'3px 8px',background:'transparent',color:palette[i%palette.length],opacity:hidden.includes(key)?.45:1,cursor:'pointer'}}>{dataset.labels?.[key]||names[key]||key}</button>)}</div><ResponsiveContainer width="100%" height={keys.length>1?'86%':'100%'}>{chart}</ResponsiveContainer></div>;
}
function Creative({block,report}:{block:PresentationBlock;report:PmaxReadableReport}){
 const [active,setActive]=useState(0),[showMarkers,setShowMarkers]=useState(true);const spec=block.creative!,media=report.media.find(m=>m.key===spec.media_key)!;
 const source=media.url?new URL(media.url):null;if(source&&media.timestamp_seconds!==null&&source.hostname.includes('youtube.com'))source.searchParams.set('t',`${Math.floor(media.timestamp_seconds)}s`);
 return <><div className={styles.creative}><div><div className={styles.image}><Image unoptimized src={`${report.media_url_base??'/api/testing/presentation/media/'}${media.key}?v=${media.sha256.slice(0,12)}`} width={media.width} height={media.height} alt={`${media.name}${media.timestamp_seconds!==null?` · ${media.timestamp_seconds}s`:''}`}/>{showMarkers&&spec.markers.map((marker,i)=><button type="button" key={i} className={styles.marker} data-active={i===active} onClick={()=>setActive(i)} style={{left:`${marker.x*100}%`,top:`${marker.y*100}%`,width:`${marker.width*100}%`,height:`${marker.height*100}%`}} aria-label={`标注 ${i+1}：${markerLabel(marker.label)}`} aria-pressed={active===i}><span>{i+1}</span></button>)}</div><div className={styles.mediaLabel}><span>{media.name}{media.timestamp_seconds!==null?` · ${media.timestamp_seconds.toFixed(1)}s`:''}</span>{source&&<a href={source.href} target="_blank" rel="noopener noreferrer">{media.kind==='frame'?'打开此视频时间点':'查看原素材'}<ExternalLink aria-hidden="true"/></a>}<label><input type="checkbox" checked={showMarkers} onChange={e=>setShowMarkers(e.target.checked)}/> 显示标注</label></div></div><div className={styles.findings}>{spec.markers.map((marker,i)=><div key={i} className={styles.finding} data-active={i===active}><button type="button" aria-pressed={active===i} onClick={()=>setActive(i)}>{i+1}. {markerLabel(marker.label)}</button><p>{marker.observation}</p><p><strong>建议：</strong>{marker.recommendation}</p><small>判断置信度：{marker.confidence}</small></div>)}</div></div></>;
}
function FreeComposition({block,report}:{block:PresentationBlock;report:PmaxReadableReport}){
 const host=useRef<HTMLDivElement>(null);
 const documentHtml=presentationDocumentHtml(report.presentation,block);
 const [slots,setSlots]=useState<{id:string;element:Element}[]>([]);
 useEffect(()=>{
  const element=host.current;if(!element)return;
  const root=element.shadowRoot??element.attachShadow({mode:'open'});
  const fragment=DOMPurify.sanitize(documentHtml,{RETURN_DOM_FRAGMENT:true,FORCE_BODY:true,ADD_TAGS:['style'],ADD_ATTR:['data-insight-chart'],FORBID_TAGS:['script','iframe','object','embed','form','input','textarea','select','foreignObject','base','link','meta'],FORBID_ATTR:['srcdoc','formaction'],ALLOW_DATA_ATTR:true});
  for(const style of fragment.querySelectorAll('style'))if(/url\s*\(|@import|@font-face|image-set|https?:|\\/i.test(style.textContent??''))style.remove();
  for(const child of fragment.querySelectorAll('[style]'))if(/url\s*\(|image-set|https?:|\\/i.test(child.getAttribute('style')??''))child.removeAttribute('style');
  if(report.media_url_base)for(const image of fragment.querySelectorAll('img')){const src=image.getAttribute('src')??'';if(src.startsWith('/api/testing/presentation/media/'))image.setAttribute('src',report.media_url_base+src.slice('/api/testing/presentation/media/'.length));}
  for(const anchor of fragment.querySelectorAll('a')){anchor.setAttribute('target','_blank');anchor.setAttribute('rel','noopener noreferrer');}
  const base=document.createElement('style');base.textContent=`:host{display:block;font:14px/1.65 system-ui,sans-serif;color:var(--foreground)}*{box-sizing:border-box}img,svg{max-width:100%}[data-insight-chart]{height:310px;width:100%;min-width:0}[data-insight-chart]>div{height:100%;width:100%;font-size:12px}[data-insight-chart] svg{overflow:visible}a{color:inherit}summary{cursor:pointer}*:focus-visible{outline:2px solid var(--accent);outline-offset:3px}@media(max-width:520px){[data-insight-chart]{height:280px}}@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}`;
  root.replaceChildren(base,fragment);
  for(const target of root.querySelectorAll('[data-insight-chart]'))target.setAttribute('role','group');
  setSlots([...root.querySelectorAll('[data-insight-chart]')].map(target=>({id:target.getAttribute('data-insight-chart')!,element:target})));
  const syncTheme=()=>{const dark=document.documentElement.classList.contains('dark');const colors=dark?{surface:'var(--night-popover)',foreground:'var(--night-text)',muted:'var(--night-muted)',border:'var(--night-outline)',accent:'#34d399',soft:'var(--night-inset)'}:{surface:'#fff',foreground:'#20242a',muted:'#707680',border:'#e4e4e7',accent:'#059669',soft:'#f4f4f5'};for(const [key,value]of Object.entries(colors))element.style.setProperty(`--${key}`,value);for(const key of ['surface','foreground','muted','border'])element.style.setProperty(`--nova-${key}`,colors[key as keyof typeof colors]);element.style.setProperty('--insight-series-1',dark?'#60a5fa':'#2563eb');element.style.setProperty('--insight-series-2',colors.accent);};
  syncTheme();const observer=new MutationObserver(syncTheme);observer.observe(document.documentElement,{attributes:true,attributeFilter:['class']});return()=>observer.disconnect();
 },[documentHtml,report.media_url_base]);
 return <><div ref={host} className={styles.freeComposition} data-composition={block.id} aria-label={block.title}/>{slots.map(slot=>{const item=block.charts?.find(chart=>chart.id===slot.id);return item?createPortal(<Chart spec={item.spec} dataset={report.datasets[item.spec.dataset_ref]}/>,slot.element,slot.id):null;})}</>;
}

export function VisualInsightSummary({html,report,scope}:{html:string;report:PmaxReadableReport;scope:string}){
 const block:PresentationBlock={id:`summary-${scope}`,scope,type:'document',title:'Summary',html,text:'',chart:null,creative:null,actions:[],charts:[]};
 return <FreeComposition block={block} report={report}/>;
}

export function InsightPresentation({report,scope,header=false,summaryOnly=false,actions,embedded=false,anchorPrefix,showReportPeriod=false}:{report:PmaxReadableReport;scope:string;header?:boolean;summaryOnly?:boolean;actions?:ReactNode;embedded?:boolean;anchorPrefix?:string;showReportPeriod?:boolean}){
 const zh=report.language!=='en';
 const groups=summaryOnly?[]:insightPresentationGroups(report.presentation,scope),structured=report.presentation.schema_version!=='insight-presentation-v1';
 return <section className={`${styles.report} ${embedded?styles.embedded:''}`} aria-label={summaryOnly?'渠道分析总结':scope==='channel'?'可视化渠道分析':'Campaign 可视化详细分析'}>
  {header&&<div className={`${styles.header} ${embedded?styles.embeddedHeader:''}`}><div className={styles.eyebrow}><Sparkles aria-hidden="true"/><span className={styles.analysisTitle}>{testingAnalysisTitle(report.channel,zh?'zh':'en',scope==='channel'?undefined:scope)}</span><span>{showReportPeriod&&(zh?'分析覆盖时间 · ':'Analysis period · ')}{report.scope==='lifetime'?(zh?'全周期':'Lifetime'):zh?'本期':'Current'} {report.period.start.slice(5).replace('-','/')}–{report.period.end.slice(5).replace('-','/')}{report.comparison.start&&<> {zh?'对比':'vs'} {report.comparison.start.slice(5).replace('-','/')}–{report.comparison.end.slice(5).replace('-','/')}</>}</span></div>{Object.keys(report.totals).length>0&&<div className={styles.kpis}>{[['Spend','spend','USD'],['Revenue','revenue','USD'],['Orders','orders','orders'],['ROAS','roas','ratio']].filter(([,key])=>Object.hasOwn(report.totals,key)).map(([label,key,unit])=><div key={key}><small>{label}</small><strong>{report.totals[key]==null?'—':format(report.totals[key]!,unit==='USD'&&report.currency===null?'amount':unit)}</strong><ComparisonValueDelta metric={key} value={report.totals[key]} previous={report.comparison_totals?.[key]}/><small>{zh?'前期':'Prior'} {report.comparison_totals?.[key]==null?'—':format(report.comparison_totals[key]!,unit==='USD'&&report.currency===null?'amount':unit)}</small></div>)}</div>}{report.presentation.summary_html?.trim()?<VisualInsightSummary html={report.presentation.summary_html} report={report} scope="channel"/>:<InsightMarkdown channel="google-pmax">{report.presentation.summary}</InsightMarkdown>}{actions}</div>}
  {groups.map((group,index)=><section id={anchorPrefix?`${anchorPrefix}-${index}`:undefined} key={group.id} className={styles.chapter}>{structured&&<h3 className={styles.chapterTitle}>{group.title}</h3>}{group.blocks.map(block=><article key={block.id} className={`${styles.card} ${block.type==='highlight'?styles.highlight:''}`}>{block.type==='document'?<FreeComposition block={block} report={report}/>:<><h4>{block.title}</h4>{block.text&&<InsightMarkdown channel="google-pmax">{block.text}</InsightMarkdown>}{block.type==='chart'&&block.chart&&<><Chart spec={block.chart} dataset={report.datasets[block.chart.dataset_ref]}/><details className={styles.details}><summary>查看数据与选图依据</summary><p>{block.chart.reason}</p><div style={{overflowX:'auto'}}><table><thead><tr><th>{block.chart.x_key}</th>{block.chart.y_keys.map(key=><th key={key}>{names[key]||key}</th>)}</tr></thead><tbody>{report.datasets[block.chart.dataset_ref].rows.map((row,i)=><tr key={i}><td>{row[block.chart!.x_key]}</td>{block.chart!.y_keys.map(key=><td key={key}>{row[key]==null?'—':format(Number(row[key]),report.datasets[block.chart!.dataset_ref].columns[key])}</td>)}</tr>)}</tbody></table></div></details></>}{block.type==='creative'&&block.creative&&<Creative block={block} report={report}/>} {block.type==='actions'&&<div className={styles.actions}>{block.actions.map((action,i)=><div key={i} className={styles.action}><span>{action.priority}</span><strong>{action.target}</strong><p>{action.action}</p><small>依据：{action.evidence}</small><small>验证：{action.validation}</small></div>)}</div>}</>}</article>)}</section>)}
 </section>;
}
