import {useCallback,useState} from 'react';
import {readSyncHistory} from './data';
import {useResource} from './useResource';

export function useSyncHistory(active:boolean,revision:number){
 const [task,setTask]=useState(''),[page,setPage]=useState(1);
 const load=useCallback(()=>{void active;void revision;return readSyncHistory(task,page);},[active,task,page,revision]);
 return {...useResource(load,false,active),task,setTask,page,setPage};
}

export function usePostMatchHistory(active:boolean,checkedAt:string|undefined){
 const load=useCallback(()=>{void checkedAt;return readSyncHistory('post-match',1);},[checkedAt]);
 return useResource(load,true,active);
}
