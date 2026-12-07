import type {ReactNode} from 'react';
import {LoadingSpinner} from '../components/LoadingSpinner';
import {Stat} from './WorkspaceUI';

export function UsersWorkspaceFrame({counts,controls,children,dialogs}:{
  counts?:[number|null,number|null,number|null];
  controls?:ReactNode;
  children?:ReactNode;
  dialogs?:ReactNode;
}){
  return <div className="management-workspace users-workspace">
    <div className="workspace-stats three">
      {['전체 사용자','K리그 1','K리그 2'].map((label,index)=><Stat key={label} label={label} value={counts?.[index]??null} unit="명" loading={!counts} indicator={false}/>)}
    </div>
    <section className="workspace-panel">
      <div className="workspace-toolbar table-toolbar user-list-toolbar"><h2>사용자 목록</h2>{controls}</div>
      {children??<LoadingSpinner label="사용자 목록 불러오는 중"/>}
    </section>
    {dialogs}
  </div>;
}
