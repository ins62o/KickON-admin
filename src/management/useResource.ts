import {useEffect,useState} from "react";
export function useResource<T>(load:()=>Promise<T>,keepPreviousData=false,enabled=true){
  const [revision,setRevision]=useState(0);
  const [state,setState]=useState<{load:(()=>Promise<T>)|null;revision:number;data:T|null;error:string}>({load:null,revision:-1,data:null,error:""});
  const [request,setRequest]=useState(()=>enabled?{load,revision}:null);
  if(enabled&&(request?.load!==load||request.revision!==revision))setRequest({load,revision});
  useEffect(()=>{
    if(!request)return;
    const {load,revision}=request;
    let disposed=false;
    const run=async()=>{
      try {
        const data=await load();
        if(!disposed)setState({load,revision,data,error:""});
      } catch(error){
        if(!disposed)setState({load,revision,data:null,error:error instanceof Error?error.message:"정보를 불러오지 못했어요"});
      }
    };
    void run();
    return()=>{disposed=true;};
  },[request]);
  const loading=state.load!==load||state.revision!==revision;
  return {data:loading&&!keepPreviousData?null:state.data,error:loading?"":state.error,loading:enabled&&loading,reload:()=>setRevision(value=>value+1)};
}
