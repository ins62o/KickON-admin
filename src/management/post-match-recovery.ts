import type {SyncHealth} from './sync-health.ts';
import {syncHistoryFamily,type SyncHistoryRow} from './sync-history.ts';
import {syncScope} from './sync-model.ts';

type League='kleague'|'kleague2';
type RetryTarget=
 | {league:League;status:'queued'|'already_requested';runId?:string}
 | {league:League;status:'not_queued'};
export type PostMatchRetryReceipt=
 | {status:'no_target';results:[];message:string}
 | {status:'queued'|'partial';results:RetryTarget[];message:string};
type RetryState='unknown'|'pending'|'verifying'|'failed'|'partial'|'recovered';
type RetryScopeOutcome={league:League;status:RetryState|'not_queued';runId?:string};
export type PostMatchRetryOutcome={status:RetryState|'no_target';results:RetryScopeOutcome[]};

const isLeague=(value:unknown):value is League=>value==='kleague'||value==='kleague2';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const record=(value:unknown)=>value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:null;

export function parsePostMatchRetryReceipt(value:unknown):PostMatchRetryReceipt|null{
 const body=record(value);
 if(!body||typeof body.message!=='string'||!body.message.trim())return null;
 const {status,message}=body;
 if(status==='no_target'){
  return body.results===undefined||Array.isArray(body.results)&&body.results.length===0?{status,message,results:[]}:null;
 }
 if((status!=='queued'&&status!=='partial')||!Array.isArray(body.results)||!body.results.length||body.results.length>2)return null;
 const results:RetryTarget[]=[];
 for(const value of body.results){
  const row=record(value);
  if(!row||!isLeague(row.league)||results.some(item=>item.league===row.league))return null;
  const {league,status,runId}=row;
  if(status==='not_queued'&&runId===undefined)results.push({league,status});
  else if(status==='queued'||status==='already_requested'){
   if(runId===undefined)results.push({league,status});
   else if(typeof runId==='string'&&uuid.test(runId))results.push({league,status,runId});
   else return null;
  }else return null;
 }
 return results.some(row=>row.status==='not_queued')===(status==='partial')?{status,message,results}:null;
}

function healthyScope(league:League,season:number,finished:number,health:SyncHealth|null){
 if(!health||!(Date.parse(health.checked_at)>=finished))return false;
 if(health.maintenance.some(issue=>issue.kind==='post_match'&&issue.league_id===league&&issue.season===season))return false;
 return !health.states.some(state=>{
  if(syncHistoryFamily(state.sync_key)!=='post-match')return false;
  const scope=syncScope(state);
  if(scope.league!==league||(scope.season!==null&&scope.season!==season))return false;
  return Boolean(state.last_error?.trim())||
   state.last_attempted_at!==null&&!(Date.parse(state.last_succeeded_at??'')>=Date.parse(state.last_attempted_at));
 });
}

function runOutcome(rows:readonly SyncHistoryRow[],runId:string,league:League,health:SyncHealth|null):RetryState{
 const matches=rows.filter(row=>row.id.toLowerCase()===`run:${runId.toLowerCase()}`);
 if(!matches.length)return 'unknown';
 const [run]=matches;
 const scope=run.league_id??run.target_id;
 if(matches.length!==1||run.source!=='run'||run.job_key!=='kickon-post-match-football-sync'||run.trigger_type!=='retry'||
  scope!==league||run.season===null||run.target_id!==null&&run.target_id!==league)return 'unknown';
 if(run.status==='queued'||run.status==='running')return 'pending';
 if(run.status==='partial')return 'partial';
 if(run.status==='failed'||run.status==='cancelled'||(run.counts?.failed??0)>0)return 'failed';
 const started=Date.parse(run.started_at),finished=Date.parse(run.finished_at??'');
 if(run.status!=='succeeded'||!(finished>=started))return 'unknown';
 return healthyScope(league,run.season,finished,health)?'recovered':'verifying';
}

export function postMatchRetryOutcome(receipt:PostMatchRetryReceipt|null,rows:readonly SyncHistoryRow[],health:SyncHealth|null):PostMatchRetryOutcome{
 if(!receipt)return {status:'unknown',results:[]};
 if(receipt.status==='no_target')return {status:'no_target',results:[]};
 const results=receipt.results.map((row):RetryScopeOutcome=>{
  if(row.status==='not_queued')return row;
  const {league,runId}=row;
  return runId?{league,runId,status:runOutcome(rows,runId,league,health)}:{league,status:'unknown'};
 });
 const priorities=['partial','failed','unknown','pending','verifying','recovered'] as const;
 const status=receipt.status==='partial'?'partial':priorities.find(state=>results.some(row=>row.status===state))??'unknown';
 return {status,results};
}
