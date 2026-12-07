import {useCallback,useRef,useState} from 'react';
import {adminApiUrl} from '../auth/api';
import {authClient,authEnvironment} from '../auth/client';
import type {AdminRole} from '../auth/policy';
import {SpinnerIcon} from '../components/LoadingSpinner';
import {readSyncHistory} from './data';
import {leagueLabel} from './model';
import {canWrite} from './permissions';
import {PostMatchEvidence} from './PostMatchEvidence';
import {parsePostMatchRetryReceipt,postMatchRetryOutcome,type PostMatchRetryReceipt} from './post-match-recovery';
import type {SyncHealth,SyncLight} from './sync-health';
import {syncHistoryFamily} from './sync-history';
import {syncMessage,type CronJob} from './sync-model';
import {useResource} from './useResource';
import {Badge,Feedback} from './WorkspaceUI';

const retryLabels={
 unknown:'결과 확인 필요',
 no_target:'재시도 대상 없음',
 pending:'처리 확인 중',
 verifying:'처리 확인 중',
 failed:'복구 실패',
 partial:'일부만 접수 또는 처리됨',
 recovered:'복구 확인',
};
const leagueRetryLabels={...retryLabels,not_queued:'미접수'};

export function PostMatchIncident({job,health,healthError,status,role,pending,onPending,onRefresh}:{
 job:CronJob;
 health:SyncHealth|null;
 healthError:string;
 status:SyncLight;
 role:AdminRole;
 pending:boolean;
 onPending:(pending:boolean)=>void;
 onRefresh:()=>void;
}){
 const [message,setMessage]=useState('');
 const [retryAction,setRetryAction]=useState<{receipt:PostMatchRetryReceipt|null}|null>(null);
 const [goalRepair,setGoalRepair]=useState<'idle'|'ready'|'checking'|'unknown'|'complete'>('idle');
 const goalRequestId=useRef<string|null>(null);
 const inFlight=useRef(false);
 const checkedAt=health?.checked_at;
 const loadHistory=useCallback(()=>{void checkedAt;return readSyncHistory('post-match',1);},[checkedAt]);
 const history=useResource(loadHistory,true);
 const healthyRead=healthError?null:health;
 const goalIssues=healthyRead?.maintenance.filter(issue=>issue.kind==='post_match'&&issue.reason_code==='GOAL_EVENTS_INCOMPLETE')??[];
 const hasGoalIssue=goalIssues.length>0||healthyRead?.states.some(state=>state.last_error==='GOAL_EVENTS_INCOMPLETE'&&syncHistoryFamily(state.sync_key)==='post-match');
 const goalScopeAvailable=goalIssues.some(issue=>issue.season===2026&&issue.league_id==='kleague2'&&issue.affected_count===3);
 const production=authEnvironment==='production';
 const showGoalRepair=production&&!retryAction&&(role==='admin'||role==='super_admin')&&(goalScopeAvailable||goalRepair!=='idle');
 const goalCheckOnly=goalRepair==='unknown'||goalRepair==='ready'&&!goalScopeAvailable;
 const canApplyGoals=goalRepair==='ready'&&goalScopeAvailable;
 const goalEvidence=goalRepair==='complete'?'verified':canApplyGoals?'missing':undefined;
 const showRetry=production&&canWrite(role,'data')&&job.active&&status.tone==='red'&&!healthError&&!hasGoalIssue&&!showGoalRepair&&!retryAction;
 const retrySubmitting=pending&&retryAction!==null;
 const rows=history.data?.rows??[];
 const outcome=postMatchRetryOutcome(retryAction?.receipt??null,history.error?[]:rows,healthyRead);
 let retryStatus=outcome.status;
 if(history.error||healthError){
  if(retryStatus==='pending'||retryStatus==='verifying')retryStatus='unknown';
 }else if(history.loading&&retryStatus==='unknown'&&retryAction?.receipt?.status==='queued'){
  retryStatus='pending';
 }
 const refresh=()=>{onRefresh();history.reload();};

 const retry=async()=>{
  if(!showRetry||inFlight.current)return;
  inFlight.current=true;onPending(true);setMessage('');
  try{
   const session=await authClient?.auth.getSession(),token=session?.data.session?.access_token;
   if(session?.error||!token){setMessage('로그인 상태를 다시 확인해 주세요');return;}
   const requestId=crypto.randomUUID();
   setRetryAction({receipt:null});
   const response=await fetch(adminApiUrl('sync-retry'),{
    method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},
    body:JSON.stringify({environment:authEnvironment,jobName:job.job_name,requestId}),signal:AbortSignal.timeout(30000),
   });
   const result=await response.json();
   const receipt=response.ok?parsePostMatchRetryReceipt(result):null;
   setRetryAction({receipt});
   if(receipt)setMessage(syncMessage(receipt.message));
   else setMessage(!response.ok&&typeof result?.error==='string'?syncMessage(result.error):'재시도 결과를 확인하지 못했어요');
   refresh();
  }catch{
   setMessage('재시도 결과를 확인하지 못했어요 상태를 다시 확인해 주세요');
   refresh();
  }finally{inFlight.current=false;onPending(false);}
 };

 const repairGoals=async(confirmed:boolean)=>{
  if(!showGoalRepair||inFlight.current||goalRepair==='complete'||confirmed&&(!goalScopeAvailable||goalRepair!=='ready'))return;
  inFlight.current=true;onPending(true);setMessage('');
  try{
   const session=await authClient?.auth.getSession(),token=session?.data.session?.access_token;
   if(session?.error||!token){setMessage('로그인 상태를 다시 확인해 주세요');return;}
   goalRequestId.current??=crypto.randomUUID();
   const requestId=goalRequestId.current;
   const check=async(apply:boolean)=>{
    const response=await fetch(adminApiUrl('sync-goal-repair'),{
     method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},
     body:JSON.stringify({environment:'production',requestId,confirmed:apply}),signal:AbortSignal.timeout(30000),
    });
    const result=await response.json();
    const allowed=apply?['repaired','already_repaired']:['ready','already_repaired'];
    if(!response.ok||result?.fixtureCount!==3||result.goalCount!==6||!allowed.includes(result.status))throw Error();
    return result.status as 'ready'|'repaired'|'already_repaired';
   };
   if(confirmed){
    setGoalRepair('checking');
    await check(true);
   }
   const result=await check(false);
   if(result==='already_repaired'){
    setGoalRepair('complete');refresh();
   }else if(confirmed||goalRepair==='unknown'){
    setGoalRepair('unknown');setMessage('보완 완료 기록을 아직 확인하지 못했어요');refresh();
   }else{
    setGoalRepair('ready');
   }
  }catch{
   if(confirmed||goalRepair==='unknown'){
    setGoalRepair('unknown');refresh();
    setMessage('보완 결과를 확인하지 못했어요 상태를 다시 확인해 주세요');
   }else setMessage('득점 기록 보완 범위를 확인하지 못했어요');
  }finally{inFlight.current=false;onPending(false);}
 };

 return <>
  <PostMatchEvidence job={job} health={healthyRead} history={history.error?[]:rows} goalEvidence={goalEvidence}/>
  {showRetry||showGoalRepair||retryAction?<section className="post-match-incident-section" aria-labelledby="post-match-action-heading">
   <h3 id="post-match-action-heading">조치 결과</h3>
   {showRetry||retrySubmitting?<><p className="field-help">현재 차단된 경기 후 갱신을 대상으로 종료 상태와 스코어를 다시 검증한 뒤 재시도를 요청해요</p>
    <div className="dialog-actions"><button type="button" className="primary-button" disabled={pending} aria-busy={pending} aria-label={pending?'재시도 요청 중':'재시도'} onClick={()=>void retry()}>{pending?<SpinnerIcon/>:'재시도'}</button></div>
   </>:null}
   {retryAction&&!pending?<div>
    <p className="post-match-result" role="status"><Badge tone={retryStatus==='recovered'?'green':retryStatus==='failed'?'red':retryStatus==='pending'||retryStatus==='verifying'?'blue':'orange'}>{retryLabels[retryStatus]}</Badge></p>
    {outcome.results.length?<ul className="post-match-attempts">{outcome.results.map(result=>{
     const run=rows.find(row=>result.runId&&row.source==='run'&&row.id===`run:${result.runId}`);
     return <li key={result.league}><b>{leagueLabel(result.league)}</b><span>{leagueRetryLabels[result.status]}</span>{run?.message&&result.status!=='recovered'?<small>{syncMessage(run.message)}</small>:null}</li>;
    })}</ul>:null}
    {retryStatus==='recovered'?<p className="field-help">재시도 실행 기록과 해당 리그의 최신 상태에서 복구를 확인했어요</p>:null}
    {retryStatus==='unknown'?<p className="field-help">실행 기록과 현재 처리 상태를 다시 조회해 주세요</p>:null}
    <div className="dialog-actions"><button type="button" className="secondary-button" disabled={history.loading} onClick={refresh}>상태 다시 확인</button></div>
   </div>:null}
   {showGoalRepair?<div>
    {goalRepair==='ready'?<p className="field-help">{canApplyGoals?'위 세 경기의 공식 득점 기록 6건을 운영 데이터에 반영해요':'보완 대상을 다시 확인해 주세요'}</p>:null}
    {goalRepair==='checking'?<p className="post-match-result" role="status"><Badge tone="blue">처리 확인 중</Badge></p>:null}
    {goalRepair==='complete'?<p className="post-match-result" role="status"><Badge tone="green">복구 확인</Badge><span>세 경기의 득점 기록 6건을 다시 대조했어요</span></p>:<>
     {goalRepair==='unknown'?<p className="post-match-result" role="status"><Badge tone="orange">결과 확인 필요</Badge></p>:null}
     <div className="dialog-actions"><button type="button" className="primary-button" disabled={pending} aria-busy={pending} aria-label={pending?'득점 기록 확인 중':undefined} onClick={()=>void repairGoals(canApplyGoals)}>
      {pending?<SpinnerIcon/>:goalCheckOnly?'상태 다시 확인':canApplyGoals?'3경기 득점 기록 보완':'득점 기록 보완 범위 확인'}
     </button></div>
    </>}
   </div>:null}
  </section>:null}
  {history.error&&!retryAction?<div className="dialog-actions"><button type="button" className="secondary-button" onClick={history.reload}>실행 기록 다시 조회</button></div>:null}
  <Feedback message={message}/>
 </>;
}
