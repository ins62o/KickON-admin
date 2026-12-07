import {fixtureDateLabel} from './fixture-schedule';
import {automaticSyncLight,type SyncHealth,type SyncLight} from './sync-health';
import {syncScheduleLabel,syncTask,type CronJob} from './sync-model';
import type {ResourceCollectionObservation} from './system-health';
import {Badge} from './WorkspaceUI';

const time=(value:string|null)=>value?fixtureDateLabel(value):'—';
export function StatusBadge({status}:{status:SyncLight}){return <span className="sync-status-badge" data-tone={status.tone} title={`${status.label} · ${status.detail}`}>{status.tone==='gray'?<span aria-label={status.label}>—</span>:<Badge tone={status.tone}>{status.tone==='orange'?status.label:status.tone==='green'?'정상':'오류'}</Badge>}</span>;}
export function AutomaticSyncTable({rows,onSelect,health=null,healthError='',resourceObservation}:{rows:CronJob[];onSelect:(job:CronJob)=>void;health?:SyncHealth|null;healthError?:string;resourceObservation:ResourceCollectionObservation|null}){
 return <div className="workspace-table-wrap"><table className="workspace-table automatic-sync-table"><caption className="visually-hidden">자동 동기화</caption><thead><tr><th>작업</th><th>예약 주기</th><th>현재 상태</th><th>최근 예약 실행</th></tr></thead><tbody>{rows.map(row=>{const task=syncTask(row.job_name),current=automaticSyncLight(row,health,healthError,resourceObservation),isLive=row.job_name==='kickon-live-football-sync';return <tr key={row.job_id} className="sync-row" onClick={event=>{event.currentTarget.querySelector('button')?.focus({preventScroll:true});onSelect(row);}}><th scope="row"><button type="button" className="sync-row-trigger" aria-haspopup="dialog" aria-label={`${task.name} 자동 동기화 정보`}><span>{task.name}</span><span className="table-mobile-note">{syncScheduleLabel(row.schedule)}{isLive?" · 약 7초마다":""}</span></button></th><td><span className="sync-schedule-tags"><Badge>{syncScheduleLabel(row.schedule)}</Badge>{isLive&&<Badge>약 7초마다</Badge>}</span>{!isLive&&task.cadenceDetail&&<span className="sync-cell-note">{task.cadenceDetail}</span>}</td><td><StatusBadge status={current}/></td><td>{time(row.last_started_at)}</td></tr>;})}</tbody></table></div>;
}
