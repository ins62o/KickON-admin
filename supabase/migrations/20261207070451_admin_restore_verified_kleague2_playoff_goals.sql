-- Restore only the six verified goals from the official 2026 K League 2
-- promotion play-off reports (meetSeq=2, gameId=273,274,275).
-- Lock the protected writer gate for the repair transaction without granting access to its table.
create function public.admin_restore_verified_kleague2_playoff_goals(
  p_actor uuid, p_request_id uuid, p_confirmed boolean
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $repair$
declare
  item record;
  fixture public.fixtures%rowtype;
  completed integer := 0;
  verified integer := 0;
  gate_mode text;
  gate_epoch bigint;
  started_at timestamptz := clock_timestamp();
begin
  if coalesce((select auth.role()), '') <> 'service_role' or not exists (
    select 1 from public.admin_users a
    where a.user_id=p_actor and a.is_active and a.role in ('admin','super_admin')
  ) then
    raise exception 'GOAL_REPAIR_ADMIN_REQUIRED' using errcode='42501';
  end if;
  if p_request_id is null or p_confirmed is null then
    raise exception 'GOAL_REPAIR_INVALID_REQUEST' using errcode='22023';
  end if;

  if p_confirmed then
    perform pg_advisory_xact_lock(hashtextextended('verified-kleague2-playoff-goals-2026',0));
    select g.mode,g.epoch into gate_mode,gate_epoch from public.m02c_gate g where g.singleton for share;
  else
    select g.mode,g.epoch into gate_mode,gate_epoch from public.m02c_gate g where g.singleton;
  end if;
  if gate_mode is distinct from 'ACTIVE' or gate_epoch is distinct from 2
    or md5(pg_get_functiondef('public.apply_finished_fixture_goal_backfill_v2(text,jsonb,jsonb)'::regprocedure))
      is distinct from 'ef3cc7c08d6613cef11fe622797d44bf' then
    raise exception 'GOAL_REPAIR_WRITER_CHANGED';
  end if;

  for item in
    with targets(provider_id,official_id,kickoff_at,home_team,away_team,home_score,away_score) as (
      values
        (19904055,274,'2026-12-02T10:00:00Z'::timestamptz,'daegu','hwaseong',1,1),
        (19904056,273,'2026-12-02T10:00:00Z'::timestamptz,'seoul-eland','busan-ipark',1,1),
        (19911184,275,'2026-12-05T07:30:00Z'::timestamptz,'seoul-eland','daegu',0,2)
    ), goals(official_id,sort_order,minute,team,scorer_id,scorer_name,scorer_ko,assist_id,assist_name,assist_ko,home_score,away_score) as (
      values
        (274,1,46,'hwaseong','193190','Leonard Pllana','플라나',null,null,null,0,1),
        (274,2,69,'daegu','219688','Cesinha','세징야','37677369','Se-jin Park','박세진',1,1),
        (273,1,11,'busan-ipark','322934','Jin-hyuk Kim','김진혁','320974','Hyun-beom Ahn','안현범',0,1),
        (273,2,23,'seoul-eland','37620364','Jae-yong Bak','박재용','218874','Euller','에울레르',1,1),
        (275,1,18,'daegu','1872776','Matheus Serafim','세라핌','12844067','Jae-hyun Go','고재현',0,1),
        (275,2,66,'daegu','12844067','Jae-hyun Go','고재현','1872776','Matheus Serafim','세라핌',0,2)
    )
    select t.*, 'sportmonks-'||t.provider_id::text as fixture_id,
      (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id','kleague:2026:2:'||t.official_id||':goal:'||g.sort_order,
        'teamId',g.team,'minute',g.minute,'sortOrder',g.sort_order,'subtype','GOAL',
        'scorerPlayerId',g.scorer_id,'scorerName',g.scorer_name,'scorerNameKo',g.scorer_ko,
        'assistPlayerId',g.assist_id,'assistName',g.assist_name,'assistNameKo',g.assist_ko,
        'homeScore',g.home_score,'awayScore',g.away_score
      )) order by g.sort_order) from goals g where g.official_id=t.official_id) as goal_events
    from targets t order by t.provider_id
  loop
    select f.* into fixture from public.fixtures f where f.id=item.fixture_id;
    if not found or (fixture.league_id,fixture.status,fixture.sportmonks_id,fixture.kickoff_at,
        fixture.home_team_id,fixture.away_team_id,fixture.home_score,fixture.away_score)
      is distinct from ('kleague2','FINISHED',item.provider_id::bigint,item.kickoff_at,
        item.home_team,item.away_team,item.home_score,item.away_score)
      or fixture.pending_goal_events is not null or fixture.cancelled_goal_events is distinct from '[]'::jsonb
      or fixture.live_updated_at is not null or fixture.last_live_event_received_at is not null then
      raise exception 'GOAL_REPAIR_FIXTURE_CHANGED';
    end if;
    if fixture.goal_events=item.goal_events and fixture.goal_events_backfilled_at is not null then
      completed:=completed+1;
      continue;
    end if;
    if fixture.goal_events is distinct from '[]'::jsonb or fixture.goal_events_backfilled_at is not null then
      raise exception 'GOAL_REPAIR_TIMELINE_CHANGED';
    end if;

    if p_confirmed then
      if public.apply_finished_fixture_goal_backfill_v2(item.fixture_id,jsonb_build_object(
        'league_id','kleague2','sportmonks_id',item.provider_id,'status','FINISHED',
        'home_score',item.home_score,'away_score',item.away_score,'goal_events','[]'::jsonb,
        'goal_events_backfilled_at',null,'live_updated_at',null
      ),item.goal_events) is distinct from true then
        raise exception 'GOAL_REPAIR_CONCURRENT_CHANGE';
      end if;
      if not exists (select 1 from public.fixtures f where f.id=item.fixture_id
        and f.goal_events=item.goal_events and f.goal_events_backfilled_at is not null) then
        raise exception 'GOAL_REPAIR_WRITE_NOT_VERIFIED';
      end if;
    end if;
    verified:=verified+1;
  end loop;

  if completed=3 then
    return jsonb_build_object('status','already_repaired','fixtureCount',3,'goalCount',6);
  end if;
  if verified<>3 then raise exception 'GOAL_REPAIR_PARTIAL_SCOPE'; end if;
  if not p_confirmed then
    return jsonb_build_object('status','ready','fixtureCount',3,'goalCount',6);
  end if;
  insert into public.sync_runs(
    id,job_key,target_type,target_id,trigger_type,environment,status,requested_by,reason,
    started_at,finished_at,updated_count,provider_request_count,metadata
  ) values (
    p_request_id,'official-kleague2-playoff-goal-repair','season','2026','manual','production','succeeded',p_actor,
    'K League official 2026 promotion play-off reports',started_at,clock_timestamp(),3,0,
    jsonb_build_object('league_id','kleague2','official_match_ids',array[273,274,275],'goal_event_count',6)
  );
  return jsonb_build_object('status','repaired','fixtureCount',3,'goalCount',6);
end
$repair$;

revoke all on function public.admin_restore_verified_kleague2_playoff_goals(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.admin_restore_verified_kleague2_playoff_goals(uuid,uuid,boolean) to service_role;
