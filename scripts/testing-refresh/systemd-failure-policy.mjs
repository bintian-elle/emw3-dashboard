export const monitoredTasks={
 'emw3-content-testing-reports.service':'Content Testing AI 报告',
 'emw3-testing-data-refresh.service':'Content Testing 数据刷新',
 'emw3-testing-google-refresh.service':'Google Testing 数据刷新',
 'emw3-testing-social-refresh.service':'Social Media 数据刷新',
 'emw3-concluded-tests.service':'已结束测试快照',
 'emw3-ai-insights-refresh.service':'EDM AI Insights',
 'emw3-website-tracking-cache.service':'Website Tracking 数据刷新',
 'emw3-edm-refresh.service':'EDM 数据采集',
 'dashboard-builder-weekly.service':'Dashboard Builder 周报',
};

export function failureAlreadyReported(service,state,startedAt=0){
 const afterStart=value=>!!value&&(!startedAt||Date.parse(value)>=startedAt);
 if(service==='emw3-edm-refresh.service')return afterStart(state.updatedAt)&&((state.attempts===1&&!state.success&&!!state.outcomes)||afterStart(state.failureSentAt));
 if(service==='emw3-content-testing-reports.service'||service==='emw3-concluded-tests.service')return !!state.error&&(afterStart(state.failureSent)||(service==='emw3-content-testing-reports.service'&&!!state.failureSent&&/^Error: Waiting for updated channel data:/.test(state.error)));
 if(service==='emw3-testing-data-refresh.service'||service==='emw3-testing-google-refresh.service'){
  const failed=Object.entries(state.items??{}).filter(([,item])=>item.error&&!item.success);
  return failed.length>0&&failed.every(([key])=>afterStart(state.notifiedKeys?.[key]));
 }
 return false;
}

export function failureMessage(service,result){
 if(!Object.hasOwn(monitoredTasks,service))throw Error('Unknown scheduled task');
 const status=['exit-code','timeout','signal','core-dump','watchdog','resources','protocol','start-limit-hit'].includes(result)?result:'failed';
 return `Dashboard 定时任务失败：${monitoredTasks[service]}\n状态：${status}\n已有数据和报告会保留，请检查任务日志。\n${service==='dashboard-builder-weekly.service'?'https://emw3-dashboard.win/ai-tools/dashboard-builder':'https://emw3-dashboard.win/bluevua/testing'}`;
}

export function dashboardWeeklyFailureDetails(lines){
 const report=String(lines).split('\n').reverse().flatMap(line=>{try{return [JSON.parse(line)];}catch{return [];}})
  .find(item=>item?.targetRange&&Array.isArray(item.results));
 if(!report)return '';
 const {start,end}=report.targetRange;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(start)||!/^\d{4}-\d{2}-\d{2}$/.test(end))return '';
 const failures=report.results.filter(row=>['bluevua','biceek','ringconn'].includes(row?.project)&&row.status==='failed').map(row=>{
  const message=String(row.message??'');
  const reason=/shopify|store revenue|store orders/i.test(message)?'Shopify 销售额或订单数据未通过完整性校验':
   /previously available source|validated source data|validated report|incomplete/i.test(message)?'一个或多个数据源未通过本周覆盖校验':
   '周报生成失败，请查看 EC2 任务日志';
  return `${row.project}: ${reason}`;
 });
 return failures.length?`${start} 至 ${end}\n${failures.join('\n')}`:'';
}
