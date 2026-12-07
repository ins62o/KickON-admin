import {useLayoutEffect,useRef} from "react";

export function useLoadingReveal<T extends HTMLElement=HTMLDivElement>(ready:boolean,active=true,key="initial"){
  const content=useRef<T>(null);
  const shown=useRef(new Set<string>());
  useLayoutEffect(()=>{
    const element=content.current;
    if(!ready||!active||!element||shown.current.has(key))return;
    shown.current.add(key);
    if(window.matchMedia("(prefers-reduced-motion: reduce)").matches)return;
    element.animate?.([{opacity:0.66},{opacity:1}],{duration:180,easing:"ease-out"});
  },[ready,active,key]);
  return content;
}
