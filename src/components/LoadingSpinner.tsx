export function SpinnerIcon({size=18}:{size?:number}){
  return <svg className="spinner-icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3.5} aria-hidden="true">
    <circle cx={12} cy={12} r={8.5} strokeOpacity={0.22}/>
    <circle cx={12} cy={12} r={8.5} pathLength={100} strokeDasharray="31 69" strokeLinecap="round" transform="rotate(-90 12 12)"/>
  </svg>;
}

export function LoadingSpinner({label,variant}:{label:string;variant?:"page"}){
  return <div className="loading-spinner" data-variant={variant} role="status" aria-label={label} aria-busy="true">
    <SpinnerIcon size={variant==="page"?32:26}/>
  </div>;
}
