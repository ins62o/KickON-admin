-- Expose worker outcomes through the existing authenticated health read.
-- Pending transfer candidates only participate after a stat projection exists.
do $patch$
declare
  definition text := pg_get_functiondef('public.get_admin_football_sync_health()'::regprocedure);
  declaration text := '  provider_disagreements jsonb := ''[]''::jsonb;';
  candidate_filter text := $original$      and c.league_id in ('kleague', 'kleague2')
  ), observations as ($original$;
  output_field text := $original$    'provider_disagreements', provider_disagreements,$original$;
  worker_queries text := $body$
  if to_regclass('public.league_standings_refresh_state') is not null then
    execute $standings$
      select coalesce(jsonb_agg(jsonb_build_object(
        'job_name', 'kickon-league-standings-refresh-v1',
        'league_id', s.league_id,
        'state', case
          when nullif(btrim(s.last_error), '') is not null then 'FAILED'
          when s.desired_revision = s.applied_revision and s.last_succeeded_at is not null then 'SUCCEEDED'
          else 'PENDING'
        end,
        'reason_code', case
          when s.last_error ~ '^[A-Z][A-Z0-9_]{1,79}$' then s.last_error
          when nullif(btrim(s.last_error), '') is not null then 'WORKER_FAILED'
        end,
        'last_succeeded_at', s.last_succeeded_at
      ) order by s.league_id), '[]'::jsonb)
      from public.league_standings_refresh_state s
      where s.season = $1 and s.league_id in ('kleague', 'kleague2')
    $standings$ into standings_worker_rows using current_season;
  end if;

  if to_regclass('public.football_fixture_refresh_v1') is not null then
    execute $fixtures$
      with latest as (
        select distinct on (r.league_id) r.league_id, r.state, r.requested_at, r.applied_at, r.completed_at
        from public.football_fixture_refresh_v1 r
        where r.season = $1 and r.league_id in ('kleague', 'kleague2')
        order by r.league_id, r.requested_at desc, r.id desc
      ), results as (
        select r.*,
          case when r.state = 'SUCCEEDED' then r.completed_at
            when r.state = 'REQUESTED' and s.last_succeeded_at >= r.applied_at then s.last_succeeded_at
          end as succeeded_at,
          case when r.state = 'ABANDONED' then 'REQUEST_ABANDONED'
            when r.state = 'REQUESTED' and s.last_attempted_at >= r.requested_at
              and nullif(btrim(s.last_error), '') is not null
              then case when s.last_error ~ '^[A-Z][A-Z0-9_]{1,79}$' then s.last_error else 'WORKER_FAILED' end
          end as reason_code
        from latest r
        left join public.football_sync_state s
          on s.sync_key = 'sportmonks-history:' || $1::text || ':' || r.league_id
      )
      select coalesce(jsonb_agg(jsonb_build_object(
        'job_name', 'kickon-current-season-fixture-refresh',
        'league_id', league_id,
        'state', case when reason_code is not null then 'FAILED'
          when succeeded_at is not null then 'SUCCEEDED' else 'PENDING' end,
        'reason_code', reason_code,
        'last_succeeded_at', succeeded_at
      ) order by league_id), '[]'::jsonb)
      from results
    $fixtures$ into fixture_worker_rows using current_season;
  end if;
$body$;
begin
  if encode(sha256(convert_to(definition, 'UTF8')), 'hex') <> 'd908e57c82400d80296f24cad757aeaf7843a2cd911b9f30f172f3027bf004f2' then
    raise exception 'UNEXPECTED_SYNC_HEALTH_DEFINITION';
  end if;

  definition := replace(definition, declaration, declaration || E'\n'
    || '  standings_worker_rows jsonb := ''[]''::jsonb;' || E'\n'
    || '  fixture_worker_rows jsonb := ''[]''::jsonb;');
  definition := replace(definition, candidate_filter, $replacement$      and c.league_id in ('kleague', 'kleague2')
      and exists (
        select 1 from public.player_scoring_stats s
        where (s.season, s.league_id, s.team_id, s.player_id) = (c.season, c.league_id, c.to_team_id, c.player_id)
      )
  ), observations as ($replacement$);
  definition := replace(definition, E'\n  return jsonb_build_object(', worker_queries || E'\n  return jsonb_build_object(');
  definition := replace(definition, output_field, output_field || E'\n'
    || '    ''worker_states'', standings_worker_rows || fixture_worker_rows,');
  if position('''worker_states''' in definition) = 0
    or position('into standings_worker_rows' in definition) = 0
    or position('(c.season, c.league_id, c.to_team_id, c.player_id)' in definition) = 0 then
    raise exception 'UNEXPECTED_SYNC_HEALTH_PATCH';
  end if;
  execute definition;
end
$patch$;
