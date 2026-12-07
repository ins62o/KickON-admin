import {useEffect,useState} from 'react';
import {AutomaticSyncDialog} from '../management/AutomaticSyncDialog';
import {automaticSyncLight} from '../management/sync-health';
import {automaticSyncJobs,syncScheduleLabel,syncTask,type CronJob} from '../management/sync-model';
import type {ResourceCollectionObservation} from '../management/system-health';
import {cloudResourceObservation,readSystemMonitoring} from '../management/system-monitoring';
import {useSyncHealth} from '../management/useSyncHealth';
import {Badge,Empty,WorkspaceSkeleton} from '../management/WorkspaceUI';

const summaryGroups={
 error:{label:'오류',tone:'red'},
 attention:{label:'확인 필요',tone:'orange'},
 healthy:{label:'정상',tone:'green'},
 disabled:{label:'중단',tone:'neutral'},
};
const groupOrder=['error','attention','healthy','disabled'] as const;
const timeFormat=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});

function ScheduledTime({value}:{value:string|null}){
 if(!value||!Number.isFinite(Date.parse(value)))return '—';
 const parts=timeFormat.formatToParts(new Date(value));
 const part=(type:string)=>parts.find(item=>item.type===type)?.value??'';
 return <time className="sync-timestamp" dateTime={value}><span>{part('month')}월 {part('day')}일</span>{' '}<strong>{part('hour')}:{part('minute')}</strong></time>;
}

export function DashboardScheduledJobs(){
 const health=useSyncHealth(true,60000);
 const [selected,setSelected]=useState<CronJob|null>(null);
 const [observation,setObservation]=useState<ResourceCollectionObservation|null>(null);
 const {data,error}=health;

 useEffect(()=>{
  if(error||!data?.jobs.some(job=>job.active&&job.job_name==='kickon-admin-resource-monitoring'))return;
  let disposed=false;
  void readSystemMonitoring('1h').then(result=>{
   if(!disposed)setObservation(cloudResourceObservation(result));
  }).catch(()=>{if(!disposed)setObservation(null);});
  return()=>{disposed=true;};
 },[data,error]);

 const counts={error:0,attention:0,healthy:0,disabled:0};
 const jobs=automaticSyncJobs(data?.jobs??[]).map(job=>{
  const status=automaticSyncLight(job,data,error,observation);
  const group=!job.active?'disabled':status.tone==='red'?'error':status.tone==='green'?'healthy':'attention';
  counts[group]++;
  return {job,status,order:groupOrder.indexOf(group)};
 }).sort((a,b)=>a.order-b.order);

 return <section id="sync" className="dashboard-panel sync-panel" aria-labelledby="sync-heading">
  <div className="panel-heading"><h2 id="sync-heading">예약 작업</h2>
   {!error&&jobs.length>0?<div className="dashboard-cron-summary" role="group" aria-label="예약 작업 요약">
    {groupOrder.map(group=><Badge key={group} tone={counts[group]>0?summaryGroups[group].tone:'neutral'}>{summaryGroups[group].label} {counts[group]}개</Badge>)}
   </div>:null}
  </div>
  {error?<Empty error={error} retry={health.reload}/>:!data?<WorkspaceSkeleton rowHeight={48}/>:jobs.length===0?<Empty message="등록된 예약 작업이 없어요"/>:null}
  {jobs.length>0?<div className="sync-table-wrap"><table>
   <thead><tr><th scope="col">작업</th><th scope="col" className="dashboard-cron-schedule">예약 주기</th><th scope="col">최근 예약 실행</th><th scope="col">현재 상태</th></tr></thead>
   <tbody>{jobs.map(({job,status})=>{
    const name=syncTask(job.job_name).name,schedule=syncScheduleLabel(job.schedule);
    return <tr key={job.job_id} className="sync-row" onClick={event=>{event.currentTarget.querySelector('button')?.focus({preventScroll:true});setSelected(job);}}>
     <th scope="row"><button type="button" className="sync-row-trigger" aria-haspopup="dialog" aria-label={`${name} 예약 작업 정보`}>{name}</button><span className="dashboard-cron-schedule-mobile">{schedule}</span></th>
     <td className="dashboard-cron-schedule">{schedule}</td>
     <td><ScheduledTime value={job.last_started_at}/></td>
     <td><Badge tone={status.tone==='gray'?'neutral':status.tone}>{status.label}</Badge></td>
    </tr>;
   })}</tbody>
  </table></div>:null}
  {selected?<AutomaticSyncDialog jobName={selected.job_name} job={selected} loading={false} error="" health={data} healthError={error} resourceObservation={observation} onClose={()=>setSelected(null)} onRetry={health.reload}/>:null}
 </section>;
}
