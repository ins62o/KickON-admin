import test from 'node:test';
import assert from 'node:assert/strict';
import type {SupabaseClient} from '@supabase/supabase-js';
import {automaticSyncErrors,automaticSyncLight,liveLeagueLight,schedulerLight,type SyncHealth,type LiveLeagueHealth} from '../src/management/sync-health.ts';
import {readSyncHealth} from '../src/management/sync-reads.ts';
import type {CronJob} from '../src/management/sync-model.ts';
const at='2026-10-20T05:30:00Z',now=Date.parse(at),old='2026-10-19T00:00:00Z';
const job:CronJob={job_id:1,job_name:'kickon-live-football-sync',schedule:'* * * * *',active:true,last_status:'succeeded',last_started_at:at,last_finished_at:at,last_message:null,failure_count_24h:0};
const league:LiveLeagueHealth={league_id:'kleague',paused:false,lineup_targets:0,live_targets:0,postponed_targets:0,due_since:null,lineup_poll_at:null,lineup_http_status:null,live_poll_at:null,live_http_status:null};
const snapshot=():SyncHealth=>({checked_at:at,jobs:[job],states:[],maintenance:[],live:{last_attempted_at:at,last_succeeded_at:at,has_error:false,running:false,leagues:[{...league},{...league,league_id:'kleague2'}]}});
const collectorJob={...job,job_name:'kickon-admin-resource-monitoring'};
const collectionSample={observedAt:at,status:'healthy'} as const;

test('a successful resource collection schedule never masks an unreachable observation',()=>{
 const health=snapshot(),failed={...collectionSample,status:'unreachable'} as const;
 assert.equal(automaticSyncLight(collectorJob,health,'',failed).label,'수집 오류');
 assert.deepEqual(automaticSyncErrors([job,collectorJob],health,'',failed),{rows:[collectorJob],count:1});
});

test('resource collection stays unconfirmed without a valid observation for the latest scheduled minute',()=>{
 const health=snapshot(),previousMinute=new Date(now-60000).toISOString();
 for(const sample of [null,{...collectionSample,observedAt:previousMinute},{...collectionSample,observedAt:'invalid'},{...collectionSample,observedAt:new Date(now+61000).toISOString()},{...collectionSample,status:'unknown'} as const]){
  assert.equal(automaticSyncLight(collectorJob,health,'',sample).tone,'gray');
  assert.equal(automaticSyncErrors([job,collectorJob],health,'',sample).count,null);
 }
});

test('an old collection observation reports a delay and measured current observations allow recovery',()=>{
 const health=snapshot();
 assert.equal(automaticSyncLight(collectorJob,health,'',{...collectionSample,observedAt:new Date(now-150001).toISOString()}).label,'수집 지연');
 for(const status of ['healthy','warning','critical'] as const){
  const sample={...collectionSample,status};
  assert.equal(automaticSyncLight(collectorJob,health,'',sample).label,'수집 정상');
  assert.equal(automaticSyncErrors([job,collectorJob],health,'',sample).count,0);
 }
 assert.equal(automaticSyncLight({...collectorJob,last_status:'failed'},health,'',collectionSample).label,'예약 오류');
 assert.equal(automaticSyncLight({...collectorJob,active:false},health,'',collectionSample).label,'중단됨');
});
test('scheduler lights distinguish disabled, failed, delayed and unsupported records with daily/range grace',()=>{
 assert.equal(schedulerLight({...job,active:false,last_status:'failed'},now).tone,'gray');
 assert.equal(schedulerLight({...job,last_status:'failed'},now).tone,'red');
 assert.equal(schedulerLight({...job,last_started_at:old},now).label,'실행 지연');
 assert.equal(schedulerLight({...job,schedule:'0 0 * * 1'},now).tone,'gray');
 assert.equal(schedulerLight({...job,last_started_at:null},now).tone,'gray');
 const daily={...job,schedule:'10 19 * * *',last_started_at:'2026-10-18T19:10:00Z'};
 assert.equal(schedulerLight(daily,Date.parse('2026-10-19T19:12:00Z')).tone,'green');
 assert.equal(schedulerLight(daily,Date.parse('2026-10-19T19:14:00Z')).tone,'red');
 assert.equal(schedulerLight({...job,schedule:'15-40/5 19 * * *',last_started_at:'2026-10-19T19:40:00Z'},now).tone,'green');
});
test('second-based watchdog schedules use actual recent starts and preserve failure and delay',()=>{
 const watchdog={...job,job_name:'kickon-native-watchdog-v1',schedule:'5 seconds'};
 assert.equal(schedulerLight(watchdog,now).label,'예약 정상');
 assert.equal(schedulerLight(watchdog,now+185000).tone,'green');
 assert.equal(schedulerLight(watchdog,now+185001).label,'실행 지연');
 assert.equal(schedulerLight({...watchdog,last_status:'failed'},now).label,'예약 오류');
 assert.equal(schedulerLight({...watchdog,last_status:'running'},now).label,'예약 실행 중');
 assert.equal(schedulerLight({...watchdog,last_started_at:null},now).tone,'gray');
 assert.equal(schedulerLight({...watchdog,schedule:'60 seconds'},now).tone,'gray');
});
test('the error count resolves with a successful watchdog and preserves an actual watchdog error',()=>{
 const health=snapshot(),watchdog={...job,job_name:'kickon-native-watchdog-v1',schedule:'5 seconds'};
 const metrics={...job,job_name:'kickon-team-metrics-reconciliation'};
 health.provider_disagreements=[{league_id:'kleague2',affected_count:2}];
 assert.equal(automaticSyncLight(metrics,health).label,'공급자 불일치');
 assert.equal(automaticSyncErrors([watchdog,metrics],health).count,0);
 assert.equal(automaticSyncErrors([{...watchdog,last_status:'failed'},metrics],health).count,1);
 assert.equal(automaticSyncErrors([{...watchdog,last_started_at:null},metrics],health).count,null);
});
test('no-match green requires an actual recent worker heartbeat, never scheduler success alone',()=>{
 const health=snapshot();assert.equal(automaticSyncLight(job,health).label,'정상 대기');
 health.live.last_succeeded_at=old;assert.equal(automaticSyncLight(job,health).tone,'red');
 health.live.running=true;assert.equal(automaticSyncLight(job,health).label,'대상 확인 중');
 health.live.last_attempted_at=old;assert.equal(automaticSyncLight(job,health).tone,'red');
 assert.equal(automaticSyncLight(job,health,'read failed').tone,'gray');
 assert.equal(automaticSyncLight(job,null).tone,'gray');
});
test('lineup and in-play lights require every needed current response and retain failure/paused/unknown states',()=>{
 const health=snapshot(),live=health.live;
 const targets={...league,lineup_targets:1,live_targets:1,due_since:old,lineup_poll_at:at,lineup_http_status:200};
 assert.equal(liveLeagueLight(targets,live,now).tone,'red');
 assert.equal(liveLeagueLight({...targets,due_since:at},live,now).tone,'gray');
 const good={...targets,live_poll_at:at,live_http_status:200};
 assert.equal(liveLeagueLight(good,live,now).label,'경기 조회 정상');
 assert.equal(liveLeagueLight({...good,live_http_status:429},live,now).label,'조회 오류');
 assert.equal(liveLeagueLight({...good,lineup_poll_at:old},live,now).tone,'red');
 assert.equal(liveLeagueLight({...good,paused:true},live,now).tone,'gray');
 assert.equal(liveLeagueLight({...good,paused:null},live,now).tone,'gray');
 assert.equal(liveLeagueLight(good,{...live,has_error:true},now).tone,'red');
 assert.equal(liveLeagueLight({...good,live_poll_at:'2099-01-01'},live,now).tone,'red');
});
test('one healthy league cannot mask another league error and inactive scheduler overrides provider success',()=>{
 const health=snapshot();health.live.leagues[1]={...league,league_id:'kleague2',live_targets:1,due_since:old};
 assert.equal(automaticSyncLight(job,health).tone,'red');assert.equal(automaticSyncLight({...job,active:false},health).tone,'gray');
 health.live.leagues[1]={...league,league_id:'kleague2',paused:true};assert.equal(automaticSyncLight(job,health).label,'수집 중단');
});
test('non-live lights name scheduler evidence separately and report current data failures',()=>{
 const health=snapshot(),squad={...job,job_name:'kickon-team-squad-refresh'};
 assert.equal(automaticSyncLight(squad,health).label,'예약 정상');
 health.states=[{sync_key:'team-squad:2026:kleague:seoul',season:2026,league_id:'kleague',last_attempted_at:at,last_succeeded_at:old,last_error:'failure'}];
 assert.equal(automaticSyncLight(squad,health).tone,'red');
 health.states[0].last_error=null;assert.equal(automaticSyncLight(squad,health).tone,'gray');
 health.states[0].last_succeeded_at=at;assert.equal(automaticSyncLight(squad,health).label,'갱신 성공');
});
test('fixture and standings jobs need a successful downstream result for both leagues',()=>{
 for(const job_name of ['kickon-current-season-fixture-refresh','kickon-league-standings-refresh-v1']){
  const refresh={...job,job_name},health=snapshot();
  assert.equal(automaticSyncLight(refresh,health).label,'갱신 확인 불가');
  const success={job_name,league_id:'kleague' as const,state:'SUCCEEDED' as const,reason_code:null,last_succeeded_at:at};
  health.worker_states=[success];
  assert.equal(automaticSyncLight(refresh,health).label,'갱신 확인 중');
  health.worker_states.push({...success,league_id:'kleague2',state:'PENDING',reason_code:'PROVIDER_SEASON_PENDING',last_succeeded_at:old});
  assert.match(automaticSyncLight(refresh,health).detail,/K리그 2.*공급자 시즌/);
  health.worker_states[1]={...success,league_id:'kleague2',last_succeeded_at:null};
  assert.equal(automaticSyncLight(refresh,health).label,'갱신 확인 중');
  health.worker_states[1]={...success,league_id:'kleague2',last_succeeded_at:old};
  assert.equal(automaticSyncLight(refresh,health).label,'갱신 성공');
  assert.equal(automaticSyncLight({...refresh,last_status:'failed'},health).label,'예약 오류');
  assert.equal(automaticSyncLight({...refresh,active:false},health).label,'중단됨');
  health.worker_states[1]={...success,league_id:'kleague2',state:'FAILED',reason_code:'FIXTURE_EVIDENCE_INVALID',last_succeeded_at:old};
  assert.equal(automaticSyncLight(refresh,health).label,'갱신 오류');
  assert.match(automaticSyncLight(refresh,health).detail,/K리그 2.*일정 근거/);
  assert.equal(automaticSyncErrors([refresh],health).count,1);
 }
});
test('data integrity issues explain the impacted data and do not mislabel push retention',()=>{
 const health=snapshot(),post={...job,job_name:'kickon-post-match-football-sync'},cleanup={...job,job_name:'kickon-push-history-retention'};
 health.maintenance=[
  {league_id:'kleague',season:2026,kind:'post_match',state:'ERROR',reason_code:'GOAL_EVENTS_INCOMPLETE',source:'data_integrity',affected_count:2},
  {league_id:'kleague2',season:2026,kind:'history',state:'BLOCKED',reason_code:'PROVIDER_SEASON_ERROR',source:'data_integrity',affected_count:3},
 ];
 const status=automaticSyncLight(post,health);
 assert.equal(status.label,'데이터 정합성 오류');
 assert.match(status.detail,/K리그 1.*2건.*득점 기록/);
 assert.equal(automaticSyncLight(cleanup,health).label,'예약 정상');
});
test('old unresolved errors and maintenance blocks survive new successful scheduler calls',()=>{
 const health=snapshot(),post={...job,job_name:'kickon-post-match-football-sync'};
 health.jobs=[post];health.states=[{sync_key:'sportmonks-post-match:2026:kleague',season:2026,league_id:'kleague',last_attempted_at:old,last_succeeded_at:'2026-10-17T00:00:00Z',last_error:'SYNC_ERROR'}];
 assert.equal(automaticSyncLight(post,health).tone,'red');assert.equal(automaticSyncErrors([post],health).count,1);
 health.states[0].last_error=null;
 health.maintenance=[{league_id:'kleague',season:2026,kind:'post_match',state:'BLOCKED',reason_code:'PROVIDER_FINISHED_REQUIRED'},{league_id:'kleague2',season:2026,kind:'post_match',state:'BLOCKED',reason_code:'FINISHED_ONLY'}];
 assert.equal(automaticSyncErrors([post],health).count,1,'Count jobs, not leagues or attempts');
 assert.match(automaticSyncLight(post,health).detail,/K리그 1.*종료 확인.*K리그 2/);
 health.maintenance=[];assert.equal(automaticSyncErrors([post],health).count,0);
});
test('unavailable or incomplete health never reports zero errors',()=>{
 const health=snapshot();assert.equal(automaticSyncErrors([job],null).count,null);assert.equal(automaticSyncErrors([job],health,'denied').count,null);
 assert.equal(automaticSyncErrors([{...job,last_started_at:null}],health).count,null);
 assert.equal(automaticSyncErrors([{...job,last_status:'failed'}],health).count,1);
});
test('provider disagreements warn only for club season stats and never hide a real sync error',()=>{
 const health=snapshot(),metrics={...job,job_name:'kickon-team-metrics-sync'},squad={...job,job_name:'kickon-team-squad-refresh'};
 health.provider_disagreements=[{league_id:'kleague2',affected_count:2}];
 const warning=automaticSyncLight(metrics,health);
 assert.equal(warning.tone,'orange');assert.equal(warning.label,'공급자 불일치');assert.match(warning.detail,/K리그 2 2건/);
 assert.equal(automaticSyncErrors([metrics],health).count,0);
 assert.equal(automaticSyncLight(squad,health).tone,'green');
 assert.equal(automaticSyncLight({...metrics,last_status:'failed'},health).tone,'red');
 health.states=[{sync_key:'team-metrics:integrity:2026:kleague2',season:2026,league_id:'kleague2',last_attempted_at:null,last_succeeded_at:null,last_error:'PLAYER_STATS_PROJECTION_MISMATCH',source:'data_integrity',affected_count:5}];
 assert.equal(automaticSyncLight(metrics,health).label,'데이터 정합성 오류');
 assert.match(automaticSyncLight(metrics,health).detail,/K리그 2.*5건.*선수 기록/);
 assert.equal(automaticSyncErrors([metrics],health).count,1);
});
test('health RPC validates evidence and keeps denied, missing or malformed responses unknown',async()=>{
 const client=(data:unknown,error:unknown=null)=>({rpc(name:string){assert.equal(name,'get_admin_football_sync_health');return {abortSignal(signal:AbortSignal){assert.ok(signal instanceof AbortSignal);return Promise.resolve({data,error});}};}} as unknown as SupabaseClient);
 assert.deepEqual(await readSyncHealth(client(snapshot())),snapshot());
 const warning={...snapshot(),provider_disagreements:[{league_id:'kleague',affected_count:13}]};
 assert.deepEqual(await readSyncHealth(client(warning)),warning);
 const worker={job_name:'kickon-current-season-fixture-refresh',league_id:'kleague',state:'PENDING',reason_code:'REQUEST_ABANDONED',last_succeeded_at:null};
 const withWorker={...snapshot(),worker_states:[worker]};
 assert.deepEqual(await readSyncHealth(client(withWorker)),withWorker);
 for(const worker_states of [null,[worker,worker],[{...worker,league_id:'unknown'}],[{...worker,state:'RUNNING'}],[{...worker,last_succeeded_at:'invalid'}]]){
  await assert.rejects(readSyncHealth(client({...snapshot(),worker_states})),/확인/);
 }
 for(const disagreement of [null,[{league_id:'other',affected_count:1}],[{league_id:'kleague',affected_count:0}],[...warning.provider_disagreements,...warning.provider_disagreements]])await assert.rejects(readSyncHealth(client({...warning,provider_disagreements:disagreement})),/확인/);
 for(const data of [null,{}, {...snapshot(),checked_at:'invalid'},{...snapshot(),live:{...snapshot().live,leagues:[league,league]}},{...snapshot(),live:{...snapshot().live,leagues:[league,{...league,league_id:'kleague2',lineup_targets:null}]}}])await assert.rejects(readSyncHealth(client(data)),/확인/);
 await assert.rejects(readSyncHealth(client(snapshot(),{message:'denied'})),/확인/);
});
