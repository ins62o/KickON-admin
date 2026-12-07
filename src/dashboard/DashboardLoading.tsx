import {LoadingSpinner} from "../components/LoadingSpinner";
import {AdminHeader} from "./AdminHeader";
import "./dashboard.css";

export function DashboardLoading(){
  return <div className="dashboard-screen"><div className="dashboard-shell">
    <AdminHeader admin={null}/>
    <main className="dashboard-main" id="dashboard-main">
      <div className="dashboard-title-row dashboard-loading-title"><h1>대시보드</h1></div>
      <LoadingSpinner label="로그인 상태 확인 중" variant="page"/>
    </main>
  </div></div>;
}
