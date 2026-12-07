import {LoadingSpinner,SpinnerIcon} from '../components/LoadingSpinner';
import type {SyncHealth,SyncLight} from './sync-health';
import {automaticSyncLight,liveLeagueLight} from './sync-health';
import {leagueLabel} from './model';
import {syncTask,syncScheduleLabel,type CronJob} from './sync-model';
import type {ResourceCollectionObservation} from './system-health';
import {StatusBadge} from './SyncOverview';
import {Info} from './TeamDetailUI';
import {Dialog,Empty,Feedback} from './WorkspaceUI';

export function AutomaticSyncDialog({jobName,job,loading,error,health,healthError,resourceObservation,onClose,onRetry,canRetry=false,canRepairGoals=false}:{jobName:string;job:CronJob|null;loading:boolean;error:string;health:SyncHealth|null;healthError:string;resourceObservation:ResourceCollectionObservation|null;onClose:()=>void;onRetry:()=>void;canRetry?:boolean;canRepairGoals?:boolean}){
 const [pending,setPending]=useState(false),[message,setMessage]=useState('');
 const requestId=useRef<string|null>(null);
 const goalRepairRequestId=useRef<string|null>(null);
 const goalRepairPending=useRef(false);
 const [goalRepair,setGoalRepair]=useState<'idle'|'ready'|'unknown'|'complete'>('idle');
 const row=health?.jobs.find(item=>item.job_name===jobName)??job;
 const current=row?automaticSyncLight(row,health,healthError,resourceObservation):null,isLive=jobName==='kickon-live-football-sync';
 const isPostMatch=jobName==='kickon-post-match-football-sync';
 const goalScopeAvailable=!healthError&&health?.maintenance.some(issue=>
  issue.kind==='post_match'&&issue.league_id==='kleague2'&&issue.reason_code==='GOAL_EVENTS_INCOMPLETE'&&issue.affected_count===3);
 const showGoalRepair=canRepairGoals&&authEnvironment==='production'&&isPostMatch&&(goalScopeAvailable||goalRepair!=='idle');
 const retry=async()=>{
  if(pending)return;setPending(true);setMessage('');requestId.current??=crypto.randomUUID();
  try{
   const session=await authClient?.auth.getSession(),token=session?.data.session?.access_token;if(!token)throw Error('로그인 상태를 다시 확인해 주세요');
   const response=await fetch(adminApiUrl('sync-retry'),{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify({environment:authEnvironment,jobName,requestId:requestId.current})});
   const result=await response.json().catch(()=>({}));if(!response.ok)throw Error(result.error||'재시도 요청을 확인하지 못했어요');
   setMessage(result.message);onRetry();
  }catch(cause){setMessage(cause instanceof Error?cause.message:'재시도 요청을 확인하지 못했어요');}
  finally{setPending(false);}
 };
 const requestGoalRepair=async(confirmed:boolean)=>{
  if(!showGoalRepair||pending||goalRepairPending.current||goalRepair==='complete'||confirmed&&(!goalScopeAvailable||goalRepair!=='ready'))return;
  goalRepairPending.current=true;setPending(true);setMessage('');
  try{
   const session=await authClient?.auth.getSession(),token=session?.data.session?.access_token;
   if(session?.error||!token){setMessage('로그인 상태를 다시 확인해 주세요');return;}
   goalRepairRequestId.current??=crypto.randomUUID();
   if(confirmed)setGoalRepair('unknown');
   const response=await fetch(adminApiUrl('sync-goal-repair'),{
    method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},
    body:JSON.stringify({environment:'production',requestId:goalRepairRequestId.current,confirmed}),signal:AbortSignal.timeout(30000),
   });
   const result=await response.json();
   if(!response.ok||result?.fixtureCount!==3||result.goalCount!==6)throw Error();
   if(!confirmed&&result.status==='ready'){
    if(goalRepair==='unknown')setMessage('득점 기록이 저장됐는지 아직 확인하지 못했어요');
    else setGoalRepair('ready');
    return;
   }
   if(result.status!=='already_repaired'&&(!confirmed||result.status!=='repaired'))throw Error();
   setGoalRepair('complete');onRetry();
  }catch{
   setMessage(confirmed||goalRepair==='unknown'?'보완 결과를 확인하지 못했어요 현재 상태를 조회해 주세요':'득점 기록 보완 범위를 확인하지 못했어요');
  }finally{goalRepairPending.current=false;setPending(false);}
 };
 const leagueStates=isLive&&row&&current?['kleague','kleague2'].map(id=>{
  const league=health?.live.leagues.find(item=>item.league_id===id);
  const status:SyncLight=!row.active||!health||healthError?current:league?liveLeagueLight(league,health.live,Date.parse(health.checked_at)):{tone:'gray',label:'확인 불가',detail:'리그별 조회 기록이 없어요'};
  return {id,status};
 }):[];
 const cadence:[string,unknown][]=isLive?[
  ['라인업 조회','경기 2시간 전부터 매분'],
  ['경기 상태 조회','시작 15분 전부터 확인'],
  ['경기 중 조회','약 7초 간격'],
 ]:row?[['조회 주기',syncScheduleLabel(row.schedule)]]:[];
 return <Dialog title={syncTask(jobName).name} className="sync-automatic-dialog" pending={pending} onClose={onClose}>
  {loading?<LoadingSpinner label="동기화 작업 정보 불러오는 중"/>:error?<Empty error={error} retry={onRetry}/>:row&&current?<>
   <div className="sync-health-header"><div className="sync-health-summary" role="status"><StatusBadge status={current}/><p>{current.detail}</p></div>
    {leagueStates.length?<div className="sync-league-statuses" role="group" aria-label="리그별 상태">{leagueStates.map(({id,status})=><span key={id} className="sync-league-status"><span>{leagueLabel(id)}</span><StatusBadge status={status}/></span>)}</div>:null}
   </div>
   <Info items={[
    ['예약 활성화',row.active?'켜짐':'꺼짐'],
    ...cadence,
   ]}/>
   {healthError?<div className="dialog-actions"><button type="button" className="secondary-button" onClick={onRetry}>다시 불러오기</button></div>:null}
   {showGoalRepair?<section aria-label="득점 기록 보완">
    {goalRepair==='ready'?<>
     <p className="field-help">운영 K리그 2 세 경기의 득점 기록 6건을 보완해요</p>
     <ul><li>12월 2일 19:00 대구 FC–화성 FC</li><li>12월 2일 19:00 서울 이랜드–부산 아이파크</li><li>12월 5일 16:30 서울 이랜드–대구 FC</li></ul>
    </>:null}
    {goalRepair==='complete'?<p role="status">3경기의 득점 기록 6건이 저장됐어요</p>:<div className="dialog-actions">
     <button type="button" className="primary-button" disabled={pending||goalRepair==='ready'&&!goalScopeAvailable} aria-busy={pending} aria-label={pending?'득점 기록 확인 중':undefined} onClick={()=>void requestGoalRepair(goalRepair==='ready')}>
      {pending?<SpinnerIcon size={18}/>:goalRepair==='ready'?'3경기 득점 기록 보완':goalRepair==='unknown'?'보완 상태 조회':'득점 기록 보완 범위 확인'}
     </button>
    </div>}
   </section>:null}
   {canRetry&&isPostMatch&&current.tone==='red'&&!healthError&&!showGoalRepair?<div className="dialog-actions"><button type="button" className="primary-button" disabled={pending} aria-busy={pending} aria-label={pending?'재시도 요청 중':'재시도'} onClick={()=>void retry()}>{pending?<SpinnerIcon size={18}/>:'재시도'}</button></div>:null}
   <Feedback message={message}/>
  </>:<Empty message="자동 동기화 작업을 찾을 수 없어요"/>}
 </Dialog>;
}
import {useRef,useState} from 'react';
import {adminApiUrl} from '../auth/api';
import {authClient,authEnvironment} from '../auth/client';
