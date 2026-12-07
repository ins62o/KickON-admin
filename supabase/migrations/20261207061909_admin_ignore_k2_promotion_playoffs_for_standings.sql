-- The K2 regular-season table excludes promotion playoff fixtures. Three finished
-- playoff fixtures have a named round and no numeric round. Exclude those named
-- rounds from both the worker claim and the completion gate.
do $patch$
declare
  claim_function constant regprocedure := 'public.claim_league_standings_refresh_v1(text,integer,uuid,integer)'::regprocedure;
  complete_function constant regprocedure := 'public.complete_league_standings_refresh_v1(text,integer,uuid,bigint,bigint,jsonb)'::regprocedure;
  claim_source text := pg_get_functiondef(claim_function);
  complete_source text := pg_get_functiondef(complete_function);
  claim_filter constant text := $filter$and (f.round between 1 and case p_league_id when 'kleague' then 38 else 34 end or f.round is null or f.round<=0)$filter$;
  complete_filter constant text := 'and (f.round is null or f.round<=0)';
  playoff_exclusion constant text := $filter$and not (
        p_league_id='kleague2' and f.status is not distinct from 'FINISHED' and f.round is null
        and coalesce(f.round_name,'') in ('Promotion Play-offs - Semi-finals','Promotion Play-offs - Final')
      )$filter$;
begin
  if md5(claim_source) <> '5dec92ad8a8003ceffab1d4804e4aa75'
    or encode(sha256(convert_to(claim_source,'UTF8')),'hex') <> 'e6640e497c333b7165756c0bfe4e8a16608e850382002c76c729620ce08de947' then
    raise exception 'K2_STANDINGS_CLAIM_DRIFT';
  end if;
  if md5(complete_source) <> '36fbf00370583eb579276d0ba1ff89a0'
    or encode(sha256(convert_to(complete_source,'UTF8')),'hex') <> 'de409ee287a4d03b0932efb04c2aa918c1214c3ae82e7f45d6d4001d5ec438a9' then
    raise exception 'K2_STANDINGS_COMPLETE_DRIFT';
  end if;
  if length(claim_source) - length(replace(claim_source,claim_filter,'')) <> length(claim_filter)
    or length(complete_source) - length(replace(complete_source,complete_filter,'')) <> length(complete_filter) then
    raise exception 'K2_STANDINGS_FILTER_DRIFT';
  end if;

  claim_source := replace(claim_source,claim_filter,claim_filter || E'\n        ' || playoff_exclusion);
  complete_source := replace(complete_source,complete_filter,complete_filter || E'\n     ' || playoff_exclusion);
  execute claim_source;
  execute complete_source;

  if pg_get_functiondef(claim_function) is distinct from claim_source
    or pg_get_functiondef(complete_function) is distinct from complete_source then
    raise exception 'K2_STANDINGS_DEFINITION_MISMATCH';
  end if;
end;
$patch$;
