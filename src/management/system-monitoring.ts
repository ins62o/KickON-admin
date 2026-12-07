import {adminApiUrl} from '../auth/api';
import {authClient,authEnvironment} from '../auth/client';
import type {MonitoringResponse,ResourceCollectionObservation,ResourceRange} from './system-health';

export async function readSystemMonitoring(range:ResourceRange):Promise<MonitoringResponse>{
 const session=await authClient?.auth.getSession();
 const token=session?.data.session?.access_token;
 if(session?.error||!token)throw Error('로그인 상태를 확인해 주세요');
 const response=await fetch(adminApiUrl('system-metrics'),{
  method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},
  body:JSON.stringify({environment:authEnvironment,range}),signal:AbortSignal.timeout(15000),
 });
 const body=await response.json();
 if(!response.ok)throw Error(body?.error||'서버 모니터링 정보를 불러오지 못했어요');
 if(!body?.current||body.range!==range||!Array.isArray(body.history)||!Array.isArray(body.events))throw Error('서버 모니터링 응답을 확인할 수 없어요');
 return body;
}

export function cloudResourceObservation(result:MonitoringResponse):ResourceCollectionObservation|null{
 const {observedAt,status}=result.current;
 return result.collectionSource==='cloud'?{observedAt,status}:null;
}
