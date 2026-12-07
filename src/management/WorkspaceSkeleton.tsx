import type {CSSProperties} from "react";
// Kept apart from WorkspaceUI so the dashboard can show it while a workspace's code is still loading.
// Each shape mirrors the layout it stands in for, so content replaces it without the page jumping.
export type SkeletonShape="table"|"list"|"cards"|"monitor"|"chart"|"detail";
type Props={shape?:SkeletonShape;rows?:number;rowHeight?:number;columns?:number;mobileColumns?:number;media?:boolean;numeric?:number};
const range=(count:number)=>Array.from({length:count},(_,index)=>index);
const line=(className:string,key?:number)=><span key={key} className={`skeleton-line ${className}`}/>;
function MonitorChartSkeleton(){
  return <div className="system-chart-plot" aria-hidden="true">
    <div className="skeleton-monitor-scale">{range(5).map(i=>line("skeleton-chart-tick",i))}</div>
    <div className="system-chart-surface skeleton-line"/>
    <div className="system-chart-times skeleton-monitor-times">{range(3).map(i=>line("skeleton-chart-tick",i))}</div>
  </div>;
}

export function WorkspaceSkeleton({shape="table",rows=5,rowHeight=56,columns=4,mobileColumns=2,media=false,numeric=0}:Props){
  const style={"--skeleton-row":`${rowHeight}px`,"--skeleton-columns":columns,"--skeleton-mobile-columns":Math.min(columns,mobileColumns)} as CSSProperties;
  return <div className={`workspace-skeleton workspace-skeleton-${shape}`} style={style} aria-busy="true" aria-label="불러오는 중" role="status">{body(shape,rows,columns,mobileColumns,media,numeric)}</div>;
}

function body(shape:SkeletonShape,rows:number,columns:number,mobileColumns:number,media:boolean,numeric:number){
  if(shape==="monitor")return <>
    <div className="system-resources" aria-hidden="true">{range(4).map(i=><div key={i} className="system-resource">
      <h3>{line("skeleton-resource-label")}</h3>
      <strong>{line("skeleton-resource-value")}</strong>
      <small>{line("skeleton-detail-value")}</small>
      <div className="system-usage-track"/>
    </div>)}</div>
    <div className="system-chart-link" aria-hidden="true">{line("skeleton-monitor-link")}</div>
    <div className="workspace-panel system-chart">
      <div className="workspace-toolbar" aria-hidden="true">{line("skeleton-text-title")}{line("skeleton-toolbar-filter")}</div>
      <MonitorChartSkeleton/>
    </div>
  </>;
  if(shape==="chart")return <MonitorChartSkeleton/>;
  if(shape==="cards")return range(2).map(i=><div key={i} className="skeleton-card">{line("skeleton-text-title")}{line("skeleton-text-note")}{line("skeleton-field")}{line("skeleton-text-note")}</div>);
  if(shape==="detail")return range(rows).map(i=><div key={i} className="skeleton-detail-row">{line("skeleton-detail-label")}{line("skeleton-detail-value")}</div>);
  const cells=(header:boolean)=>range(columns).map(column=><span key={column} className={`skeleton-cell${column>=columns-numeric?" skeleton-cell-numeric":""}`} data-hide-mobile={column>=mobileColumns||undefined}>{!header&&column===0&&media?line("skeleton-media"):null}{line(header?"skeleton-cell-head":column===0?"skeleton-cell-primary":"skeleton-cell-text")}</span>);
  return <>
    {shape==="table"?<div className="skeleton-table-head" aria-hidden="true">{cells(true)}</div>:null}
    {range(rows).map(row=><div key={row} className="skeleton-table-row" aria-hidden="true">{shape==="table"?cells(false):<span className="skeleton-cell">{media?line("skeleton-media"):null}{line("skeleton-cell-primary")}</span>}</div>)}
  </>;
}

// Shown while a workspace's code downloads: the same frame as the screen that replaces it.
export function WorkspacePageSkeleton({stats,tabs=0,tabsFirst=false,shape="table",statsClassName="",table}:{stats:number;tabs?:number;tabsFirst?:boolean;shape?:SkeletonShape;statsClassName?:string;table?:Pick<Props,"columns"|"mobileColumns"|"rowHeight"|"media"|"numeric"|"rows">}){
  // Narrow screens swap the tab row for a select, so the skeleton does the same.
  const tabRow=tabs?<><div className="skeleton-tabs">{range(tabs).map(i=>line("skeleton-tab",i))}</div>{line("skeleton-tabs-select")}</>:null;
  return <div className="management-workspace workspace-page-skeleton" aria-busy="true" aria-label="불러오는 중">
    {tabsFirst?<>{tabRow}<div className="workspace-toolbar standalone">{line("skeleton-text-title")}{line("skeleton-toolbar-action")}</div></>:null}
    {stats?<div className={`workspace-stats${stats===3?" three":""}${statsClassName?` ${statsClassName}`:""}`}>{range(stats).map(i=><div key={i} className="workspace-stat">{line("skeleton-text-label")}{line("skeleton-text-value")}</div>)}</div>:null}
    {tabsFirst?null:tabRow}
    {shape==="monitor"?<WorkspaceSkeleton shape="monitor"/>:<section className="workspace-panel"><div className="workspace-toolbar">{line("skeleton-text-title")}{line("skeleton-toolbar-filter")}</div><WorkspaceSkeleton shape={shape} {...table}/></section>}
  </div>;
}
