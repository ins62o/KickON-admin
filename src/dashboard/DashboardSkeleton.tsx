import {AdminHeader} from "./AdminHeader";
import "./dashboard.css";
export function ProviderGaugeSkeleton({label}:{label?:string}){
  return <section className="dashboard-panel provider-panel" role={label?"status":undefined} aria-label={label} aria-busy={label?"true":undefined}>
    <div className="panel-heading" aria-hidden="true"><h2>스포츠 API 사용량</h2></div>
    <div className="gauge" aria-hidden="true">
      <svg viewBox="0 0 260 145"><path d="M25 126 A105 105 0 0 1 235 126" className="quota-track"/></svg>
      <span className="skeleton-line dashboard-gauge-reading"/>
    </div>
    <div className="provider-limit" aria-hidden="true"><span className="skeleton-line dashboard-gauge-caption"/></div>
    <div className="gauge-totals" aria-hidden="true">
      {[0,1].map(i=><div key={i}><span className="skeleton-line dashboard-reading-caption"/><b className="skeleton-line dashboard-gauge-total"/></div>)}
    </div>
  </section>;
}
export function DashboardJobsSkeleton(){
  return <section id="sync" className="dashboard-panel sync-panel" role="status" aria-label="예약 작업 불러오는 중" aria-busy="true">
    <div className="panel-heading" aria-hidden="true"><h2>예약 작업</h2><span className="skeleton-line dashboard-jobs-summary-placeholder"/></div>
    <div className="dashboard-cron-jobs" aria-hidden="true">
      {[0,1,2,3,4].map(i=><div key={i} className="dashboard-cron-job">
        <div><span className="skeleton-line dashboard-job-name-placeholder"/><span className="skeleton-line dashboard-job-schedule-placeholder"/></div>
        <span className="skeleton-line dashboard-job-time-placeholder"/>
        <span className="skeleton-line dashboard-job-state-placeholder"/>
      </div>)}
    </div>
  </section>;
}
export function DashboardBodySkeleton(){
  return <div className="dashboard-body-skeleton" role="status" aria-label="대시보드 불러오는 중" aria-busy="true">
    <div className="overview-grid" aria-hidden="true">{[0,1,2,3].map(i=><div className="overview-metric" key={i}>
      <div className="metric-heading"><span className="metric-icon skeleton-line"/><span className="skeleton-line dashboard-metric-label"/></div>
      <div className="metric-skeleton"/>
    </div>)}</div>
    <div className="dashboard-charts" aria-hidden="true">
      <div className="dashboard-panel activity-panel">
        <div className="panel-heading"><h2>이용 추이</h2><span className="skeleton-line dashboard-period-placeholder"/></div>
        <div className="chart-legend"><span className="skeleton-line dashboard-reading-caption"/><span className="skeleton-line dashboard-reading-caption"/></div>
        <div className="line-chart">
          <div className="chart-scale">{[0,1,2,3,4].map(i=><span key={i} className="skeleton-line dashboard-chart-tick"/>)}</div>
          <div className="line-plot"><span className="skeleton-line dashboard-chart-plot"/></div>
        </div>
        <div className="chart-detail"><span className="skeleton-line dashboard-job-time-placeholder"/></div>
      </div>
      <ProviderGaugeSkeleton/>
    </div>
    <DashboardJobsSkeleton/>
  </div>;
}
export function DashboardSkeleton(){return <div className="dashboard-screen"><div className="dashboard-shell"><AdminHeader admin={null}/><main className="dashboard-main" aria-busy="true"><div className="dashboard-title-row"><h1>대시보드</h1><span className="skeleton-line dashboard-refresh-placeholder" aria-hidden="true"/></div><DashboardBodySkeleton/></main></div></div>;}
