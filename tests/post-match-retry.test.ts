import test from 'node:test';
import assert from 'node:assert/strict';
import type {SupabaseClient} from '@supabase/supabase-js';
import {selectPostMatchRows} from '../supabase/functions/_shared/postMatchScope.ts';
import {retryPostMatch,retryScopeId} from '../server/post-match-retry.ts';
import {parsePostMatchRetryReceipt,postMatchRetryOutcome} from '../src/management/post-match-recovery.ts';
import type {SyncHealth} from '../src/management/sync-health.ts';
import type {SyncHistoryRow} from '../src/management/sync-history.ts';
const now=Date.parse('2026-10-20T12:00:00Z');
const expected={id:'finished',sportmonks_id:1,league_id:'kleague',home_team_id:'home',away_team_id:'away',home_provider_id:10,away_provider_id:20,status:'FINISHED',provider_status:'FINISHED',post_match_synced_at:null,post_match_sync_due_at:'2026-10-18T12:00:00Z'};
const row={...expected,_historyProviderState:'FT',home_score:2,away_score:1};
test('post-match rows exclude live, future, already repaired and unrelated season fixtures',()=>{
 const snapshots=[expected,{...expected,id:'live',status:'LIVE'},{...expected,id:'future',status:'SCHEDULED'},{...expected,id:'done',post_match_synced_at:'2026-10-19T12:00:00Z'},{...expected,id:'notdue',post_match_sync_due_at:'2026-10-21T00:00:00Z'}];
 assert.deepEqual(selectPostMatchRows([row,{...row,id:'live',_historyProviderState:'INPLAY_2ND_HALF'},{...row,id:'future',status:'SCHEDULED',_historyProviderState:'NS'}],snapshots,now),[row]);
});
test('post-match guard conditions stay strict and pending provider/live handoff is retryable',()=>{
 for(const raw of ['NS','INPLAY_PENALTIES','SUSPENDED','PENDING','AWARDED',null])assert.throws(()=>selectPostMatchRows([{...row,_historyProviderState:raw}],[expected],now),/CRON46_RETRY/);
 assert.throws(()=>selectPostMatchRows([row],[{...expected,provider_status:'LIVE'}],now),/CRON46_RETRY/);
 assert.throws(()=>selectPostMatchRows([{...row,home_team_id:'another'}],[expected],now),/IDENTITY_REVIEW/);
 assert.throws(()=>selectPostMatchRows([{...row,home_score:null}],[expected],now),/INVALID_RESULT/);
 assert.throws(()=>selectPostMatchRows([],[],now),/NO_DUE/);
 assert.throws(()=>selectPostMatchRows([row,row],[expected],now),/DUPLICATE/);
});
const request='11111111-1111-4111-8111-111111111111';
test('retry request IDs are stable per environment and league',()=>{
 assert.equal(retryScopeId(request,'production','kleague'),retryScopeId(request,'production','kleague'));
 assert.notEqual(retryScopeId(request,'production','kleague'),retryScopeId(request,'development','kleague'));
 assert.notEqual(retryScopeId(request,'production','kleague'),retryScopeId(request,'production','kleague2'));
});
function fixture(raw='FT'){
 const calls:string[]=[];
 const client={rpc:async(name:string,args?:Record<string,unknown>)=>{
  calls.push(name);if(name==='admin_post_match_retry_scope')return {data:[{league_id:'kleague',generation:2,fixtures:[expected]}],error:null};
  assert.equal(args?.p_actor,'actor');assert.deepEqual(args?.p_fixture_ids,['finished']);return {data:{status:'queued',run_id:'run'},error:null};
 }} as unknown as SupabaseClient;
 const fetcher=(async(input:unknown,options?:RequestInit)=>{assert.ok(String(input).startsWith('https://api.sportmonks.com/'));assert.equal((options?.headers as Record<string,string>).Authorization,'provider-private');return Response.json({data:{id:26894,league_id:1034,fixtures:[{id:1,state:{developer_name:raw},participants:[{id:10,meta:{location:'home'}},{id:20,meta:{location:'away'}}],scores:[{participant_id:10,description:'CURRENT',score:{goals:2}},{participant_id:20,description:'CURRENT',score:{goals:1}}]}]}});}) as typeof fetch;
 return {client,calls,fetcher};
}
test('provider recheck precedes the guarded enqueue and never claims completed work',async()=>{
 const f=fixture();const result=await retryPostMatch(f.client,'actor','production',request,'provider-private',f.fetcher);
 assert.equal(result.status,'queued');assert.deepEqual(f.calls,['admin_post_match_retry_scope','admin_request_post_match_retry']);
 assert.ok(!JSON.stringify(result).includes('provider-private'));
});
test('a missing provider result or invalid request never resets blocked state',async()=>{
 const f=fixture('INPLAY_2ND_HALF');await assert.rejects(retryPostMatch(f.client,'actor','production',request,'provider-private',f.fetcher),/차단을 유지/);
 assert.deepEqual(f.calls,['admin_post_match_retry_scope']);
 await assert.rejects(retryPostMatch(f.client,'actor','production','bad','provider-private',f.fetcher));assert.equal(f.calls.length,1);
});

const runId='11111111-1111-4111-8111-222222222222';
const result={league:'kleague2',status:'queued',runId} as const;
const receipt={status:'queued',results:[result],message:'재시도를 요청했어요'};
const failedLeague={league:'kleague',status:'not_queued'} as const;
const completedRun:SyncHistoryRow={
 id:`run:${runId}`,source:'run',job_key:'kickon-post-match-football-sync',status:'succeeded',
 started_at:'2026-10-20T12:00:00Z',finished_at:'2026-10-20T12:01:00Z',last_succeeded_at:null,
 message:null,season:2026,league_id:'kleague2',target_id:null,trigger_type:'retry',counts:null,quarantines:[],
};
const syncHealth:SyncHealth={
 checked_at:'2026-10-20T12:01:01Z',jobs:[],states:[],maintenance:[],
 live:{last_attempted_at:null,last_succeeded_at:null,has_error:false,running:false,leagues:[]},
};

test('retry receipt validation preserves partial, no-target, and untrackable accepted scopes',()=>{
 assert.deepEqual(parsePostMatchRetryReceipt(receipt),receipt);
 assert.deepEqual(parsePostMatchRetryReceipt({status:'no_target',message:'대상 없음'}),{status:'no_target',message:'대상 없음',results:[]});
 const partial={...receipt,status:'partial',results:[result,failedLeague]};
 assert.deepEqual(parsePostMatchRetryReceipt(partial),partial);
 const withoutRun=parsePostMatchRetryReceipt({...receipt,results:[{league:'kleague2',status:'already_requested'}]});
 assert.equal(postMatchRetryOutcome(withoutRun,[completedRun],syncHealth).status,'unknown');
 for(const invalid of [null,{...receipt,results:[result,result]},{...receipt,results:[failedLeague]},{...receipt,results:[{...result,runId:'invalid'}]},{...partial,results:[result]},{status:'no_target',results:[result],message:'대상 없음'}]){
  assert.equal(parsePostMatchRetryReceipt(invalid),null);
 }
});

test('recovery needs an exact successful retry run and a health snapshot from its completion or later',()=>{
 const parsed=parsePostMatchRetryReceipt(receipt);
 assert.equal(postMatchRetryOutcome(null,[completedRun],syncHealth).status,'unknown');
 assert.equal(postMatchRetryOutcome(parsed,[],syncHealth).status,'unknown');
 assert.equal(postMatchRetryOutcome(parsed,[{...completedRun,status:'queued',finished_at:null}],syncHealth).status,'pending');
 for(const unproven of [
  {...completedRun,id:'schedule:other',source:'schedule'}, {...completedRun,source:'state'},
  {...completedRun,job_key:'different-post-match'}, {...completedRun,trigger_type:'cron'},
  {...completedRun,league_id:'kleague'}, {...completedRun,league_id:null,target_id:null},
  {...completedRun,league_id:'kleague2',target_id:'kleague'}, {...completedRun,target_id:'a-fixture'}, {...completedRun,finished_at:null},
  {...completedRun,season:null},
 ] as SyncHistoryRow[])assert.notEqual(postMatchRetryOutcome(parsed,[unproven],syncHealth).status,'recovered');
 assert.equal(postMatchRetryOutcome(parsed,[completedRun],null).status,'verifying');
 assert.equal(postMatchRetryOutcome(parsed,[completedRun],{...syncHealth,checked_at:completedRun.started_at}).status,'verifying');
 assert.equal(postMatchRetryOutcome(parsed,[completedRun],syncHealth).status,'recovered');
 assert.equal(postMatchRetryOutcome(parsed,[{...completedRun,league_id:null,target_id:'kleague2'}],syncHealth).status,'recovered');
});

test('retained errors and pending states block verified recovery without hiding terminal run outcomes',()=>{
 const parsed=parsePostMatchRetryReceipt(receipt);
 const blocked={league_id:'kleague2',season:2026,kind:'post_match',state:'BLOCKED',reason_code:'FINISHED_ONLY'} as const;
 assert.equal(postMatchRetryOutcome(parsed,[completedRun],{...syncHealth,maintenance:[blocked]}).status,'verifying');
 assert.equal(postMatchRetryOutcome(parsed,[completedRun],{...syncHealth,maintenance:[{...blocked,league_id:'kleague'}]}).status,'recovered');
 const scoped={sync_key:'sportmonks-post-match:2026:kleague2',season:2026,league_id:'kleague2',last_attempted_at:completedRun.started_at,last_succeeded_at:null,last_error:null};
 assert.equal(postMatchRetryOutcome(parsed,[completedRun],{...syncHealth,states:[scoped]}).status,'verifying');
 assert.equal(postMatchRetryOutcome(parsed,[completedRun],{...syncHealth,states:[{...scoped,last_succeeded_at:completedRun.finished_at,last_error:'RECORDED_ERROR'}]}).status,'verifying');
 assert.equal(postMatchRetryOutcome(parsed,[completedRun],{...syncHealth,states:[{...scoped,last_succeeded_at:completedRun.finished_at}]}).status,'recovered');
 assert.equal(postMatchRetryOutcome(parsed,[{...completedRun,counts:{inserted:1,updated:null,skipped:null,failed:1}}],syncHealth).status,'failed');
 assert.equal(postMatchRetryOutcome(parsed,[{...completedRun,status:'failed'}],syncHealth).status,'failed');
 assert.equal(postMatchRetryOutcome(parsed,[{...completedRun,status:'partial'}],syncHealth).status,'partial');
 const partiallyQueued=parsePostMatchRetryReceipt({...receipt,status:'partial',results:[result,failedLeague]});
 const partial=postMatchRetryOutcome(partiallyQueued,[completedRun],syncHealth);
 assert.equal(partial.status,'partial');
 assert.deepEqual(partial.results.map(scope=>scope.status),['recovered','not_queued']);
});
