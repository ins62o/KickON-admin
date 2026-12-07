import {useEffect,useState} from 'react';
import type {AdminRole} from '../auth/policy';
import {AutomaticSyncDialog} from '../management/AutomaticSyncDialog';
import {usePostMatchHistory} from '../management/useSyncHistory';
import {automaticSyncLight} from '../management/sync-health';
import {automaticSyncJobs,syncTask,type CronJob} from '../management/sync-model';
import type {ResourceCollectionObservation} from '../management/system-health';
import {cloudResourceObservation,readSystemMonitoring} from '../management/system-monitoring';
import {useSyncHealth} from '../management/useSyncHealth';
import {Badge,Empty} from '../management/WorkspaceUI';

const jobGroups={
 error:{order:0,label:'오류',tone:'red'},
 attention:{order:1,label:'주의',tone:'orange'},
 healthy:{order:2,label:'정상',tone:'green'},
} as const;
const timeFormat=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});

function ScheduledTime({value}:{value:string|null}){
 if(!value||!Number.isFinite(Date.parse(value)))return '—';
 const parts=timeFormat.formatToParts(new Date(value));
 const part=(type:string)=>parts.find(item=>item.type===type)?.value??'';
 return <time className="sync-timestamp" dateTime={value}><span>{part('month')}월 {part('day')}일</span>{' '}<strong>{part('hour')}:{part('minute')}</strong></time>;
}

export function DashboardScheduledJobs({role,active,refreshVersion,hasLoaded,onInitialReady}:{
 role:AdminRole;active:boolean;refreshVersion:number;hasLoaded:boolean;onInitialReady:()=>void;
}){
 const health=useSyncHealth(active,60000,refreshVersion);
 const [selected,setSelected]=useState<CronJob|null>(null);
 const [observation,setObservation]=useState<ResourceCollectionObservation|null>();
 const {data,error}=health;
 const postMatchHistory=usePostMatchHistory(active&&selected?.job_name==='kickon-post-match-football-sync',data?.checked_at);
 const needsObservation=!error&&Boolean(data?.jobs.some(job=>job.active&&job.job_name==='kickon-admin-resource-monitoring'));
 const ready=Boolean(data||error)&&(hasLoaded||!needsObservation||observation!==undefined);
 if(!active&&selected)setSelected(null);

 useEffect(()=>{
  if(!active||!needsObservation)return;
  let disposed=false;
  void readSystemMonitoring('1h').then(result=>{
   if(!disposed)setObservation(cloudResourceObservation(result));
  }).catch(()=>{if(!disposed)setObservation(null);});
  return()=>{disposed=true;};
 },[active,data,needsObservation]);
 useEffect(()=>{
  if(active&&ready)onInitialReady();
 },[active,ready,onInitialReady]);

 if(!ready)return null;

 const counts={error:0,attention:0};
 const overviewJobs=(data?.jobs??[]).filter(job=>job.active||job.job_name!=='kickon-native-watchdog-v1');
 const jobs=automaticSyncJobs(overviewJobs).map(job=>{
  const status=automaticSyncLight(job,data,error,observation??null);
  const group=status.tone==='red'?'error':status.tone==='green'?'healthy':'attention';
  if(group!=='healthy')counts[group]++;
  return {job,status,group:jobGroups[group]};
 }).sort((a,b)=>a.group.order-b.group.order);

 return <section id="sync" className="dashboard-panel sync-panel" aria-labelledby="sync-heading">
  <div className="panel-heading">
   <h2 id="sync-heading">예약 작업</h2>
   {!error&&(counts.error>0||counts.attention>0)?<div className="dashboard-cron-summary" role="group" aria-label="예약 작업 요약">
    {counts.error>0?<span data-tone="red">{jobGroups.error.label} {counts.error}개</span>:null}
    {counts.attention>0?<span data-tone="orange">{jobGroups.attention.label} {counts.attention}개</span>:null}
   </div>:null}
  </div>
  {error?<Empty error={error} retry={health.reload}/>:jobs.length===0?<Empty message="등록된 예약 작업이 없어요"/>:null}
  {jobs.length>0?<ul className="dashboard-cron-jobs" role="list" aria-label="예약 작업 목록">
   {jobs.map(({job,status,group})=>{
    const name=syncTask(job.job_name).name;
    const id=`dashboard-cron-${job.job_id}`;
    return <li key={job.job_id} className="dashboard-cron-job" title={status.detail}>
     <div className="dashboard-cron-job-name">
      <button type="button" className="sync-row-trigger" aria-haspopup="dialog" aria-label={`${name} 예약 작업 정보`} aria-describedby={`${id}-time ${id}-status`} onClick={()=>setSelected(job)}>{name}</button>
     </div>
     <div id={`${id}-time`} className="dashboard-cron-time"><span className="visually-hidden">최근 예약 실행 </span><ScheduledTime value={job.last_started_at}/></div>
     <div id={`${id}-status`} className="dashboard-cron-status"><span className="visually-hidden">현재 상태 </span><Badge tone={group.tone}>{group.label}</Badge></div>
    </li>;
   })}
  </ul>:null}
  {selected?<AutomaticSyncDialog jobName={selected.job_name} job={selected} loading={false} error="" health={data} healthError={error} postMatchHistory={postMatchHistory} resourceObservation={observation??null} role={role} onClose={()=>setSelected(null)} onRetry={health.reload}/>:null}
 </section>;
}
