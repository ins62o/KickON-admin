import { Component, Suspense, lazy, useCallback, useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { Image, Headset, MessageSquareText, RefreshCw, UsersRound, type LucideIcon } from "lucide-react";
import type { AdminIdentity } from "../auth/policy";
import { authClient, authConfig } from "../auth/client";
import { AnimatedNumber } from "../components/AnimatedNumber";
import { AdminHeader } from "./AdminHeader";
import { pages, pageFromUrl, pageUrl, operationTabFromUrl, type OperationTab, type Page } from "./navigation";
import { ActivityChart, ProviderGauge } from "./DashboardCharts";
import { LoadingSpinner, SpinnerIcon } from "../components/LoadingSpinner";
import { useLoadingReveal } from "../components/useLoadingReveal";
import { Toast } from "../components/Toast";
import { parseProviderUsage, readDashboard, readProviderUsage, readRecordedProviderUsage, recordedUsageIsFresh, type DashboardData, type ProviderUsage } from "./data";
import "./dashboard.css";
import "../management/workspace.css";

// Each menu's code is fetched the first time it is opened, so signing in and the dashboard do not wait for every workspace.
const UsersWorkspace=lazy(()=>import("../management/UsersWorkspace").then(module=>({default:module.UsersWorkspace})));
const OperationsWorkspace=lazy(()=>import("../management/OperationsWorkspace").then(module=>({default:module.OperationsWorkspace})));
const DataWorkspace=lazy(()=>import("../management/DataWorkspace").then(module=>({default:module.DataWorkspace})));
const DashboardScheduledJobs=lazy(()=>import("./DashboardScheduledJobs").then(module=>({default:module.DashboardScheduledJobs})));
// Code that cannot be fetched or rendered leaves the header and other menus usable and offers a reload.
class LoadBoundary extends Component<{children:ReactNode;fallback?:ReactNode;onFailure?:()=>void},{failed:boolean}>{
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  componentDidCatch(){this.props.onFailure?.();}
  render(){
    if(!this.state.failed)return this.props.children;
    return this.props.fallback??<><Toast message="화면을 불러오지 못했어요 새로고침해 주세요"/><div className="sync-empty" role="status"><button type="button" className="sync-row-trigger" onClick={()=>window.location.reload()}>새로고침</button></div></>;
  }
}

function Metric({ label, value, unit, icon: Icon, href, onClick }: { href: string; onClick: (event: MouseEvent<HTMLAnchorElement>) => void; label: string; value: number | null; unit: "명" | "건"; icon: LucideIcon }) {
  return <a className="overview-metric overview-metric-link" href={href} onClick={onClick} aria-label={`${label} 목록 보기`}>
    <div className="metric-heading"><span className="metric-icon" aria-hidden="true"><Icon size={18} strokeWidth={1.7} /></span><h2>{label}</h2></div>
    <strong className="metric-value">{value === null ? "—" : <AnimatedNumber value={value}/>}<span className="metric-unit">{value !== null ? unit : ""}</span></strong>
  </a>;
}

export function Dashboard({ admin, pending, error, signOut }: { admin: AdminIdentity; pending: boolean; error: string; signOut: () => Promise<void> }) {
  const [page, setPage] = useState<Page>(()=>pageFromUrl(window.location.href));
  const [dashboardVisited,setDashboardVisited]=useState(page==="dashboard");
  const [usersVisited,setUsersVisited]=useState(page==="users");
  if(page==="dashboard"&&!dashboardVisited)setDashboardVisited(true);
  if(page==="users"&&!usersVisited)setUsersVisited(true);
  const [operationTab,setOperationTab]=useState<OperationTab>(()=>operationTabFromUrl(window.location.href));
  const navigate=(next:Page,tab:OperationTab="community")=>{
    if(next===page&&(next!=="operations"||tab===operationTab))return;
    window.history.pushState(null,"",pageUrl(window.location.href,next,tab));
    setPage(next);setOperationTab(tab);
  };
  const metricLink=(next:Page,tab:OperationTab="community")=>({
    href:pageUrl(window.location.href,next,tab),
    onClick:(event:MouseEvent<HTMLAnchorElement>)=>{
      if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
      event.preventDefault();navigate(next,tab);
    },
  });
  useEffect(()=>{
    const restore=()=>{setPage(pageFromUrl(window.location.href));setOperationTab(operationTabFromUrl(window.location.href));};
    window.addEventListener("popstate",restore);
    return()=>window.removeEventListener("popstate",restore);
  },[]);
  const [period,setPeriod]=useState(7);
  const [data, setData] = useState<DashboardData>();
  const [provider, setProvider] = useState<{provider:ProviderUsage;failed:boolean}>();
  const [revision, setRevision] = useState(0);
  const [jobRefreshVersion,setJobRefreshVersion]=useState(0);
  const [refreshing,setRefreshing]=useState(false);
  const [jobsReady,setJobsReady]=useState(false);
  const markJobsReady=useCallback(()=>setJobsReady(true),[]);
  const dashboardReady=Boolean(data&&provider&&jobsReady);
  const dashboardContent=useLoadingReveal(dashboardReady,page==="dashboard");
  const refresh=()=>{setRefreshing(true);setRevision(value=>value+1);setJobRefreshVersion(value=>value+1);};
  useEffect(() => {
    if(page!=="dashboard")return;
    let disposed = false;
    const allowance=authConfig?.providerAllowance??null;
    const overview=readDashboard(authClient,allowance,authConfig?.environment,{provider:false})
      .then(result=>{if(!disposed)setData(result);});
    const usage=(async()=>{
      if(!authClient){setProvider({provider:parseProviderUsage(null,allowance),failed:true});return;}
      const recorded=await readRecordedProviderUsage(authClient,allowance);
      if(disposed)return;
      if(recordedUsageIsFresh(recorded.observedAt)){setProvider(recorded);return;}
      // An unexpired observation can fill the card while the live check runs.
      if(recorded.provider.remaining!==null)setProvider(previous=>previous??recorded);
      const live=await readProviderUsage(authClient,allowance,authConfig?.environment,fetch,recorded);
      if(!disposed)setProvider(live);
    })();
    void Promise.allSettled([overview,usage]).then(()=>{if(!disposed)setRefreshing(false);});
    return () => { disposed = true; };
  }, [revision,page]);
  useEffect(()=>{
    if(page!=="dashboard")return;
    const update=()=>{if(!document.hidden)setRevision(value=>value+1);};
    const resetAt=Date.parse(provider?.provider.resetAt??"");
    const delay=resetAt>Date.now()?Math.min(60000,resetAt-Date.now()+100):60000;
    const timer=setTimeout(update,delay);
    document.addEventListener("visibilitychange",update);
    return()=>{clearTimeout(timer);document.removeEventListener("visibilitychange",update);};
  },[page,data,provider]);
  useEffect(()=>{document.title=`KICKON | ${pages[page]}`;},[page]);
  const total = data?.summary.totalProfiles ?? null;
  const hasError = (data && Object.values(data.errors).some(Boolean)) || provider?.failed;
  const warning = error || (page === "dashboard" && dashboardReady && !refreshing && hasError ? "일부 현황을 불러오지 못했어요" : "");
  return <div className="dashboard-screen">
    <a href="#dashboard-main" className="skip-link">본문으로 바로가기</a>
    <div className="dashboard-shell">
      <AdminHeader admin={admin} page={page} onNavigate={navigate} pending={pending} signOut={signOut}/>
      <main id="dashboard-main" tabIndex={-1} className="dashboard-main">
        <div className="dashboard-title-row"><h1>{pages[page]}</h1>{page==="dashboard"?(
          <button className="admin-icon-button" type="button" aria-label="새로고침" title="새로고침" aria-busy={refreshing} disabled={!dashboardReady||refreshing} onClick={refresh}>
            {refreshing?<SpinnerIcon size={20}/>:<RefreshCw size={20} aria-hidden="true"/>}
          </button>
        ):null}</div>
        {warning ? <Toast key={`${revision}:${warning}`} message={warning} /> : null}
        <div className="console-content">
        {page==="dashboard"&&!dashboardReady?<LoadingSpinner label="대시보드 불러오는 중" variant="page"/>:null}
        <div ref={dashboardContent} hidden={page!=="dashboard"||!dashboardReady}>
        {dashboardReady&&data&&provider?<>
        <section className="overview-grid" aria-label="운영 요약">
          <Metric {...metricLink("users")} label="전체 사용자" value={total} unit="명" icon={UsersRound} />
          <Metric {...metricLink("operations","community")} label="커뮤니티" value={data.metrics.posts} unit="건" icon={MessageSquareText} />
          <Metric {...metricLink("operations","attendances")} label="직관 인증" value={data.metrics.attendances} unit="건" icon={Image} />
          <Metric {...metricLink("operations","inquiries")} label="1:1 문의" value={data.metrics.openInquiries} unit="건" icon={Headset} />
        </section>
        <div className="dashboard-charts"><ActivityChart trend={data.trend} failed={data.errors.trend} period={period} onPeriodChange={setPeriod}/><ProviderGauge quota={provider.provider} failed={provider.failed}/></div>
        </>:null}
        {dashboardVisited?<LoadBoundary onFailure={markJobsReady} fallback={<section className="dashboard-panel sync-panel"><h2>예약 작업</h2><div className="sync-empty"><button type="button" className="sync-row-trigger" onClick={()=>window.location.reload()}>예약 작업 다시 불러오기</button></div></section>}><Suspense fallback={null}><DashboardScheduledJobs role={admin.role} active={page==="dashboard"} refreshVersion={jobRefreshVersion} hasLoaded={jobsReady} onInitialReady={markJobsReady}/></Suspense></LoadBoundary>:null}
        </div>
        <div hidden={page!=="users"}>{usersVisited?<LoadBoundary><Suspense fallback={<LoadingSpinner label="사용자 목록 불러오는 중" variant="page"/>}><UsersWorkspace active={page==="users"}/></Suspense></LoadBoundary>:null}</div>
        {page === "operations" || page === "data" ? <LoadBoundary key={page}><Suspense fallback={<LoadingSpinner label={`${pages[page]} 불러오는 중`} variant="page"/>}>
          {page === "operations" ? <OperationsWorkspace admin={admin} tab={operationTab} onTabChange={tab=>navigate("operations",tab)}/> : <DataWorkspace admin={admin}/>}
        </Suspense></LoadBoundary> : null}
        </div>
      </main>
    </div>
  </div>;
}
