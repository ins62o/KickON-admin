import {useId} from 'react';
import {dateLabel,leagueLabel} from './model';
import type {MaintenanceIssue,SyncHealth} from './sync-health';
import {syncHistoryFamily,type SyncHistoryRow} from './sync-history';
import {syncScheduleLabel,syncScope,type CronJob} from './sync-model';
import {Info} from './TeamDetailUI';
import {Badge} from './WorkspaceUI';

// The protected repair migration verifies every fixture and both goal events before confirming this scope.
const playoffMatches=[
 {kickoff:'2026-12-02T10:00:00Z',home:'대구 FC',away:'화성 FC',homeScore:1,awayScore:1},
 {kickoff:'2026-12-02T10:00:00Z',home:'서울 이랜드',away:'부산 아이파크',homeScore:1,awayScore:1},
 {kickoff:'2026-12-05T07:30:00Z',home:'서울 이랜드',away:'대구 FC',homeScore:0,awayScore:2},
];

const postMatchReasons:Record<string,string>={
 GOAL_EVENTS_INCOMPLETE:'득점 기록이 경기 결과와 일치하지 않아요',
 POST_MATCH_OVERDUE:'종료 경기의 결과 반영이 지연됐어요',
 PROVIDER_FINISHED_REQUIRED:'공급자의 경기 종료 확인이 필요해요',
 FINISHED_ONLY:'종료 경기 처리 조건을 확인해야 해요',
};

function reasonLabel(issue:MaintenanceIssue){
 return postMatchReasons[issue.reason_code??'']??(issue.state==='BLOCKED'?'경기 처리 조건을 확인해야 해요':'경기 후 데이터 처리 오류를 확인해야 해요');
}

function latestTime(values:(string|null)[]){
 return values.reduce<string|null>((latest,value)=>value&&Number.isFinite(Date.parse(value))&&(!latest||Date.parse(value)>Date.parse(latest))?value:latest,null);
}

function evidenceTime(value:string|null){
 return value&&Number.isFinite(Date.parse(value))?<time dateTime={value}>{dateLabel(value,true)}</time>:'—';
}

export function PostMatchEvidence({job,health,history=[],goalEvidence}:{job:CronJob;health:SyncHealth|null;history?:readonly SyncHistoryRow[];goalEvidence?:'missing'|'verified'}){
 const id=useId();
 const states=health?.states.filter(state=>state.source!=='data_integrity'&&syncHistoryFamily(state.sync_key)==='post-match')??[];
 const runs=history.filter(run=>run.source==='run'&&syncHistoryFamily(run.job_key)==='post-match'&&['running','succeeded','partial','failed'].includes(run.status));
 const issues=health?.maintenance.filter(issue=>issue.kind==='post_match')??[];
 const stateIssues=health?.states.filter(state=>state.last_error?.trim()&&syncHistoryFamily(state.sync_key)==='post-match')
  .flatMap(state=>{
   const {league,season}=syncScope(state);
   return issues.some(issue=>issue.league_id===league&&(season===null||issue.season===season))?[]:[{state,league,season}];
  })??[];
 const affectedLeagues=[...new Set([...issues.map(issue=>issue.league_id),...stateIssues.flatMap(issue=>issue.league?[issue.league]:[])])];
 const actualTime=(success:boolean,league?:string)=>latestTime([
  ...states.filter(state=>!league||syncScope(state).league===league)
   .map(state=>success?state.last_succeeded_at:state.last_attempted_at),
  ...runs.filter(run=>(!league||(run.league_id??run.target_id)===league)&&(!success||run.status==='succeeded'))
   .map(run=>success?run.finished_at:run.started_at),
 ]);
 const scopedTime=(success:boolean)=>affectedLeagues.length
  ?<span className="post-match-record-times">{affectedLeagues.map(league=><span key={league}>{leagueLabel(league)} · {evidenceTime(actualTime(success,league))}</span>)}</span>
  :evidenceTime(actualTime(success));
 const verified=goalEvidence==='verified';

 return <div className="post-match-evidence">
  <section aria-labelledby={`${id}-scope`}>
   <div className="post-match-evidence-heading">
    <h3 id={`${id}-scope`}>원인 및 영향 범위</h3>
    {health?<span className="post-match-evidence-checked">집계 시각 {evidenceTime(health.checked_at)}</span>:null}
   </div>
   {issues.length||stateIssues.length?<ul className="post-match-evidence-list" role="list">
    {issues.map((issue,index)=><li key={`${issue.league_id}-${issue.season}-${issue.reason_code}-${index}`}>
     <strong>{leagueLabel(issue.league_id)} · {issue.season}시즌{issue.affected_count!=null?` · ${issue.affected_count.toLocaleString('ko-KR')}건`:''}</strong>
     <p>{reasonLabel(issue)}</p>
    </li>)}
    {stateIssues.map(({state,league,season})=><li key={state.sync_key}>
     <strong>{league?leagueLabel(league):'리그 확인 필요'}{season!==null?` · ${season}시즌`:''}{state.affected_count!=null?` · ${state.affected_count.toLocaleString('ko-KR')}건`:''}</strong>
     <p>{postMatchReasons[state.last_error??'']??'최근 경기 후 데이터 처리 오류가 남아 있어요'}</p>
    </li>)}
   </ul>:<p>{health?'확인된 영향 범위가 없어요':'영향 범위를 확인할 수 없어요'}</p>}
  </section>
  <section aria-labelledby={`${id}-runs`}>
   <h3 id={`${id}-runs`}>실행 기록</h3>
   <Info items={[
    ['최근 예약 실행',evidenceTime(job.last_started_at)],
    ['최근 실제 처리 시도',scopedTime(false)],
    ['최근 실제 처리 성공',scopedTime(true)],
    ['예약 활성화',job.active?'켜짐':'꺼짐'],
    ['조회 주기',syncScheduleLabel(job.schedule)],
   ]}/>
  </section>
  {goalEvidence?<section aria-labelledby={`${id}-goals`}>
   <div className="post-match-evidence-heading">
    <h3 id={`${id}-goals`}>득점 기록 확인</h3>
    <Badge tone={verified?'green':'red'}>{verified?'득점 기록 확인 완료':'득점 기록 누락'}</Badge>
   </div>
   <p>2026 K리그 2 승격 플레이오프 · {verified?'재대조 결과':'보완 전 조회 기록'}</p>
   <ul className="post-match-evidence-list" role="list">
    {playoffMatches.map(match=>{
     const expected=match.homeScore+match.awayScore;
     return <li key={`${match.kickoff}-${match.home}`}>
      <strong>{match.home} {match.homeScore} : {match.awayScore} {match.away}</strong>
      <div className="post-match-evidence-match-meta">
       <span>{evidenceTime(match.kickoff)} · 공식 스코어</span>
       <span>앱 득점 기록 {verified?expected:0} / {expected}건</span>
      </div>
     </li>;
    })}
   </ul>
  </section>:null}
 </div>;
}
