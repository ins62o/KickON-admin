import { Component, Suspense, lazy, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Image, Headset, MessageSquareText, RefreshCw, UsersRound, type LucideIcon } from "lucide-react";
import type { AdminIdentity } from "../auth/policy";
import { authClient, authConfig } from "../auth/client";
import { AnimatedNumber } from "../components/AnimatedNumber";
import { AdminHeader } from "./AdminHeader";
import { pages, pageFromUrl, pageUrl, operationTabFromUrl, dataTabFromUrl, pushKindFromUrl, teamIdFromUrl, type OperationTab, type Page } from "./navigation";
import { DashboardBodySkeleton, DashboardJobsSkeleton, ProviderGaugeSkeleton } from "./DashboardSkeleton";
import { ActivityChart, ProviderGauge } from "./DashboardCharts";
import { Toast } from "../components/Toast";
import { parseProviderUsage, readDashboard, readProviderUsage, readRecordedProviderUsage, recordedUsageIsFresh, type DashboardData, type ProviderUsage } from "./data";
import "./dashboard.css";
import {WorkspacePageSkeleton} from "../management/WorkspaceSkeleton";
import {pushDeliveryMetrics} from "../management/push-model";
import "../management/workspace.css";

// Each menu's code is fetched the first time it is opened, so signing in and the dashboard do not wait for every workspace.
const UsersWorkspace=lazy(()=>import("../management/UsersWorkspace").then(module=>({default:module.UsersWorkspace})));
const OperationsWorkspace=lazy(()=>import("../management/OperationsWorkspace").then(module=>({default:module.OperationsWorkspace})));
const DataWorkspace=lazy(()=>import("../management/DataWorkspace").then(module=>({default:module.DataWorkspace})));
const DashboardScheduledJobs=lazy(()=>import("./DashboardScheduledJobs").then(module=>({default:module.DashboardScheduledJobs})));
// Code that cannot be fetched or rendered leaves the header and other menus usable and offers a reload.
class LoadBoundary extends Component<{children:ReactNode},{failed:boolean}>{
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){
    if(!this.state.failed)return this.props.children;
    return <><Toast message="화면을 불러오지 못했어요 새로고침해 주세요"/><div className="sync-empty" role="status"><button type="button" className="sync-row-trigger" onClick={()=>window.location.reload()}>새로고침</button></div></>;
  }
}

function Metric({ label, value, unit, icon: Icon, loading, href, onClick }: { href: string; onClick: (event: MouseEvent<HTMLAnchorElement>) => void; label: string; value: number | null; unit: "명" | "건"; icon: LucideIcon; loading: boolean }) {
  return <a className="overview-metric overview-metric-link" href={href} onClick={onClick} aria-label={`${label} 목록 보기`}>
    <div className="metric-heading"><span className="metric-icon" aria-hidden="true"><Icon size={18} strokeWidth={1.7} /></span><h2>{label}</h2></div>
    {loading ? <div className="metric-skeleton" aria-label="불러오는 중" /> : <strong className="metric-value">{value === null ? "—" : <AnimatedNumber value={value}/>}<span className="metric-unit">{value !== null ? unit : ""}</span></strong>}
  </a>;
}

export function Dashboard({ admin, pending, error, signOut }: { admin: AdminIdentity; pending: boolean; error: string; signOut: () => Promise<void> }) {
  const [page, setPage] = useState<Page>(()=>pageFromUrl(window.location.href));
  const [usersVisited,setUsersVisited]=useState(page==="users");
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
  const content=useRef<HTMLElement>(null);
  const [period,setPeriod]=useState(7);
  const [data, setData] = useState<DashboardData>();
  const [provider, setProvider] = useState<{provider:ProviderUsage;failed:boolean}>();
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const refresh=()=>{setLoading(true);setRevision(value=>value+1);};
  useEffect(() => {
    if(page!=="dashboard")return;
    let disposed = false;
    const allowance=authConfig?.providerAllowance??null;
    // Render the dashboard as soon as its own reads finish; the live provider check fills its card later.
    void readDashboard(authClient,allowance,authConfig?.environment,{provider:false}).then(result => {
      if (disposed) return;
      setData(result); setLoading(false);
    });
    void (async()=>{
      if(!authClient){setProvider({provider:parseProviderUsage(null,allowance),failed:true});return;}
      // Show the usage the sync jobs recorded right away; only ask Sportmonks when that record is over a minute old.
      const recorded=await readRecordedProviderUsage(authClient,allowance);
      if(disposed)return;
      if(recorded.provider.remaining!==null)setProvider({provider:recorded.provider,failed:false});
      if(recordedUsageIsFresh(recorded.observedAt))return;
      const live=await readProviderUsage(authClient,allowance,authConfig?.environment,fetch,recorded);
      if(!disposed)setProvider(live);
    })();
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
  useEffect(() => {
    document.title = `KICKON | ${pages[page]}`;
    if(window.matchMedia("(prefers-reduced-motion: reduce)").matches)return;
    const animation=content.current?.animate([{opacity:.3,transform:"translateY(7px)"},{opacity:1,transform:"translateY(0)"}],{duration:240,easing:"cubic-bezier(.2,.7,.2,1)"});
    return()=>animation?.cancel();
  }, [page]);
  const total = data?.summary.totalProfiles ?? null;
  const hasError = (data && Object.values(data.errors).some(Boolean)) || provider?.failed;
  const warning = error || (page === "dashboard" && !loading && hasError ? "일부 현황을 불러오지 못했어요" : "");
  const dataTab=page==="data"?dataTabFromUrl(window.location.href):null;
  const dataDetail=dataTab==="push"?Boolean(pushKindFromUrl(window.location.href)):dataTab==="teams"&&Boolean(teamIdFromUrl(window.location.href));
  return <div className="dashboard-screen">
    <a href="#dashboard-main" className="skip-link">본문으로 바로가기</a>
    <div className="dashboard-shell">
      <AdminHeader admin={admin} page={page} onNavigate={navigate} pending={pending} signOut={signOut}/>
      <main ref={content} id="dashboard-main" tabIndex={-1} className="dashboard-main">
        <div className="dashboard-title-row"><h1>{pages[page]}</h1>{page==="dashboard"?(
          <button className="admin-icon-button" type="button" aria-label="새로고침" title="새로고침" aria-busy={loading} disabled={loading} onClick={refresh}>
            <RefreshCw size={20} aria-hidden="true"/>
          </button>
        ):null}</div>
        {warning ? <Toast key={`${revision}:${warning}`} message={warning} /> : null}
        <div className="console-content">
        <div hidden={page !== "dashboard"}>
        {loading ? <DashboardBodySkeleton/> : <>
        <section className="overview-grid" aria-label="운영 요약" aria-busy={loading}>
          <Metric {...metricLink("users")} label="전체 사용자" value={total} unit="명" icon={UsersRound} loading={loading} />
          <Metric {...metricLink("operations","community")} label="커뮤니티" value={data?.metrics.posts ?? null} unit="건" icon={MessageSquareText} loading={loading} />
          <Metric {...metricLink("operations","attendances")} label="직관 인증" value={data?.metrics.attendances ?? null} unit="건" icon={Image} loading={loading} />
          <Metric {...metricLink("operations","inquiries")} label="1:1 문의" value={data?.metrics.openInquiries ?? null} unit="건" icon={Headset} loading={loading} />
        </section>
        <div className="dashboard-charts"><ActivityChart trend={data?.trend} failed={Boolean(data?.errors.trend)} period={period} onPeriodChange={setPeriod}/>{provider?<ProviderGauge quota={provider.provider} failed={provider.failed}/>:<ProviderGaugeSkeleton label="스포츠 API 사용량 불러오는 중"/>}</div>
        {page==='dashboard'?<LoadBoundary><Suspense fallback={<DashboardJobsSkeleton/>}><DashboardScheduledJobs/></Suspense></LoadBoundary>:null}
        </>}
        </div>
        <div hidden={page!=="users"}>{usersVisited?<LoadBoundary><Suspense fallback={<WorkspacePageSkeleton stats={3} table={{columns:3,mobileColumns:3,rowHeight:64,media:true,numeric:2}}/>}><UsersWorkspace active={page==="users"}/></Suspense></LoadBoundary>:null}</div>
        {page === "operations" || page === "data" ? <LoadBoundary key={page}><Suspense fallback={page === "operations"
          ? <WorkspacePageSkeleton stats={3} tabs={7} shape={operationTab==="app-updates"||operationTab==="marketing"?"cards":"table"}/>
          : <WorkspacePageSkeleton stats={dataTab==="monitoring"||dataDetail?0:dataTab==="push"?pushDeliveryMetrics.length+2:4} tabs={5} tabsFirst
              shape={dataTab==="monitoring"?"monitor":dataDetail?"detail":"table"} statsClassName={dataTab==="push"?"push-overview":""}/>}>
          {page === "operations" ? <OperationsWorkspace admin={admin} tab={operationTab} onTabChange={tab=>navigate("operations",tab)}/> : <DataWorkspace admin={admin}/>}
        </Suspense></LoadBoundary> : null}
        </div>
      </main>
    </div>
  </div>;
}
