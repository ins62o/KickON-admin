/* global window, document, localStorage, MutationObserver, innerWidth, innerHeight, getComputedStyle, FormData */
import process from 'node:process';
import console from 'node:console';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {URL} from 'node:url';
import {createRequire} from 'node:module';
import {setTimeout} from 'node:timers';
import {authFixture,managementFixture,monitoringFixture} from './fixtures.mjs';
const loadPackage=createRequire(import.meta.url);
const {chromium}=loadPackage(process.env.PLAYWRIGHT_MODULE_PATH||'playwright');
const base=process.env.QA_BASE_URL||'http://127.0.0.1:5173';
const artifacts=process.env.QA_ARTIFACT_DIR||path.join(os.tmpdir(),'kickon-admin-qa');
fs.mkdirSync(artifacts,{recursive:true});
const results=[];
const dependencyBase=process.env.QA_DEPENDENCY_BASE||'/node_modules/.vite/deps';
const html=(role,screen)=>`<!doctype html><html lang="ko" data-seed data-seed-color-mode="light-only"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/src/pretendard.css"><link rel="stylesheet" href="/src/kickon-ui.css"><link rel="stylesheet" href="/src/styles.css"><link rel="stylesheet" href="/src/admin-design.css"></head><body><div id="qa"></div><script type="module">import RefreshRuntime from '/@react-refresh';RefreshRuntime.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;const rm=await import('${dependencyBase}/react.js');const React=rm.default??rm;const dm=await import('${dependencyBase}/react-dom_client.js');const {createRoot}=dm.default??dm;const {initializeTheme}=await import('/src/theme.ts');initializeTheme();const {Dashboard}=await import('/src/dashboard/Dashboard.tsx');const {LoginPage}=await import('/src/components/LoginPage.tsx');createRoot(document.getElementById('qa')).render(${JSON.stringify(screen)}==='login'?React.createElement(LoginPage,{checking:false,pending:false,error:'',signIn:async()=>{}}):React.createElement(Dashboard,{admin:{userId:'qa',email:'qa@example.test',displayName:'QA',role:${JSON.stringify(role)}},pending:false,error:'',signOut:async()=>{window.qa.signOut=true}}));</script></body></html>`;
const ready=page=>page.waitForFunction(()=>[...document.querySelectorAll('[aria-busy="true"]')].every(el=>el.getClientRects().length===0),{},{timeout:12000});
const statValues=scope=>scope.locator('.workspace-stat > strong').evaluateAll(nodes=>nodes.map(node=>{const copy=node.cloneNode(true);copy.querySelectorAll('.visually-hidden').forEach(el=>el.remove());return copy.textContent;}));
const menu=(page,name)=>page.getByRole('navigation',{name:'관리자 메뉴',exact:true}).getByRole('button',{name,exact:true});
const readStarted=(page,name)=>page.waitForFunction(name=>window.qa?.reads.some(row=>row.name===name),name);
const renderFrame=page=>page.evaluate(()=>new Promise(resolve=>window.requestAnimationFrame(()=>window.requestAnimationFrame(resolve))));
async function releaseRead(page,name){
 await page.evaluate(name=>window.qa.releaseRead(name),name);
 await page.waitForFunction(name=>window.qa.settledReads.includes(name),name);
 await renderFrame(page);
}
async function holdModule(context,name){
 const {promise,resolve}=Promise.withResolvers();
 await context.route(`${base}/src/management/${name}.tsx*`,async route=>{await promise;await route.continue();});
 return resolve;
}
async function onlyPageSpinner(page,label){
 const spinner=page.getByRole('status',{name:label,exact:true});
 await spinner.locator('.spinner-icon').waitFor();
 assert.equal(await page.locator('main .loading-spinner:visible').count(),1);
 assert.equal(await page.getByRole('navigation',{name:'관리자 메뉴',exact:true}).isVisible(),true);
 return spinner;
}
const animationCount=page=>page.evaluate(()=>window.qaAnimations.length);
async function assertContentReveal(page,content,expected=1){
 await renderFrame(page);
 const animations=await content.evaluate(el=>window.qaAnimations
  .filter(({target})=>target.contains(el))
  .map(({frames,duration,easing,visible,navigation})=>({frames,duration,easing,visible,navigation})));
 assert.equal(animations.length,expected);
 if(expected)assert.deepEqual(animations[0],{
  frames:[{opacity:'0.66'},{opacity:'1'}],duration:180,easing:'ease-out',visible:true,navigation:false,
 });
}
async function select(page,label,option){await page.getByRole('combobox',{name:new RegExp(`^${label}:`)}).click();await page.getByRole('option',{name:option,exact:true}).click();await page.getByRole('listbox',{name:label,exact:true}).waitFor({state:'hidden'});}
// Picks a date in the KICKON calendar: opens it, goes through the year and month pages and clicks the day.
async function chooseInCalendar(page,label,value){const [year,month]=value.split('-').map(Number);const calendar=page.getByRole('dialog',{name:`${label} 달력`});await calendar.waitFor();await calendar.locator('.date-picker-title').click();await calendar.locator('.date-picker-title').click();for(let i=0;i<20;i++){const [first,last]=(await calendar.locator('.date-picker-title').textContent()).match(/\d+/g).map(Number);if(year>=first&&year<=last)break;await calendar.getByRole('button',{name:year<first?'이전 연도':'다음 연도',exact:true}).click();}await calendar.getByRole('button',{name:String(year),exact:true}).click();await calendar.getByRole('button',{name:`${month}월`,exact:true}).click();await calendar.locator(`[data-date="${value}"]`).click();await calendar.waitFor({state:'hidden'});}
async function pickDate(page,label,value){await page.getByRole('button',{name:new RegExp(`^${label}:`)}).click();await chooseInCalendar(page,label,value);}
async function pickFieldDate(scope,page,label,value){await scope.getByRole('button',{name:`${label} 달력 열기`,exact:true}).click();await chooseInCalendar(page,label,value);}
async function tab(page,name){const button=page.getByRole('tab',{name,exact:true});if(await button.isVisible())await button.click();else await select(page,'관리 항목',name);await ready(page);}
async function dataTab(page,name){
 const navigation=page.locator('.data-navigation');
 await navigation.waitFor();
 const button=navigation.getByRole('button',{name,exact:true});
 if(await button.isVisible())await button.click();else await select(page,'관리 항목',name);
}
async function closeDialog(page){await page.getByRole('dialog').getByRole('button',{name:'닫기',exact:true}).click();await page.getByRole('dialog').waitFor({state:'hidden'});}
async function openFixture(page,index=0,edit=false){await page.locator('.fixture-schedule-table tbody tr').nth(index).locator('td').last().click();const modal=page.getByRole('dialog',{name:'경기 일정 정보',exact:true});await modal.waitFor();if(edit)await modal.getByRole('button',{name:'일정 수정',exact:true}).click();return modal;}
async function openDashboardPostMatch(page){
 await page.getByRole('button',{name:'경기 후 데이터 갱신 예약 작업 정보',exact:true}).click();
 const modal=page.getByRole('dialog',{name:'경기 후 데이터 갱신',exact:true});
 await modal.waitFor();
 return modal;
}
async function run(browser,name,callback,options={}){
 if(process.env.QA_FILTER&&!new RegExp(process.env.QA_FILTER).test(name))return;
 const context=await browser.newContext({viewport:{width:1440,height:1000},reducedMotion:'reduce',acceptDownloads:true,...options.context});
 await context.addInitScript(({theme,initial})=>{localStorage.setItem('kickon-admin-theme',theme);window.qaInitial=initial},{theme:options.theme||'light',initial:options.initial||{}});
 if(options.captureAnimations)await context.addInitScript(()=>{
  window.qaAnimations=[];
  const animate=window.Element.prototype.animate;
  const navigation='.dashboard-header,.dashboard-title-row,.data-navigation,[role="tablist"],.workspace-tabs-mobile';
  window.Element.prototype.animate=function(...args){
   const animation=animate.apply(this,args);
   const {duration,easing}=animation.effect.getTiming();
   const metadata=['offset','computedOffset','easing','composite'];
   const frames=animation.effect.getKeyframes().map(frame=>Object.fromEntries(Object.entries(frame).filter(([key])=>!metadata.includes(key))));
   window.qaAnimations.push({target:this,frames,duration,easing,visible:this.getClientRects().length>0,
    navigation:Boolean(this.closest(navigation)||this.querySelector(navigation))});
   return animation;
  };
 });
 await context.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin!==base)return route.abort();if(url.pathname==='/api/admin/system-metrics'&&options.initial?.monitoring){const payload=monitoringFixture(options.initial.monitoring,route.request().postDataJSON().range);payload.restart={allowed:['admin','super_admin'].includes(options.role||'admin'),configured:Boolean(options.initial.restart),projectRef:'a'.repeat(20),cooldownUntil:null};return route.fulfill({json:payload});}if(url.pathname==='/api/admin/project-restart'){if(!options.initial?.restart)return route.abort();const body=route.request().postDataJSON();return (async()=>{await page.evaluate(body=>window.qa.writes.push({name:'project-restart',body}),body);await new Promise(resolve=>setTimeout(resolve,600));return options.initial.restart==='error'?route.fulfill({status:503,json:{error:'QA 재시작 요청을 처리하지 못했어요'}}):route.fulfill({status:202,json:{status:options.initial.restart,cooldownUntil:new Date(Date.now()+300000).toISOString(),message:options.initial.restart==='accepted'?'DB 서버 재시작 요청을 보냈어요 복구 상태는 모니터링에서 확인해 주세요':'재시작 요청의 처리 결과를 확인할 수 없어요 모니터링을 확인하고 중복 요청을 피해주세요'}});})();}if(url.pathname==='/preview-qa')return route.fulfill({contentType:'text/html',body:html(options.role||'admin',url.searchParams.get('qaScreen')==='login'?'login':'dashboard')});if(url.pathname==='/src/auth/client.ts')return route.fulfill({contentType:'application/javascript',body:options.initial?.environment==='production'?authFixture.replace("authEnvironment='development'","authEnvironment='production'"):authFixture});if(url.pathname==='/src/management/data.ts')return route.fulfill({contentType:'application/javascript',body:managementFixture});return route.continue()});
 await context.route(`${base}/teams/team-0.webp`,route=>route.fulfill({path:path.resolve('public/teams/seoul.webp')}));
 const page=await context.newPage();page.setDefaultTimeout(12000);const errors=[];page.on('pageerror',error=>errors.push(error.message));const start=Date.now();
 try{await page.goto(`${base}/preview-qa?page=${options.page||'dashboard'}${options.tab?`&tab=${options.tab}`:''}${options.push?`&push=${options.push}`:''}${options.sync?`&sync=${options.sync}`:''}`);await page.locator('.dashboard-header').waitFor();await callback(page,context);assert.deepEqual(errors,[],'No unhandled browser errors');results.push({name,passed:true,durationMs:Date.now()-start});console.log(`PASS ${name}`)}catch(error){await page.screenshot({path:path.join(artifacts,`failure-${results.length}.png`),fullPage:true}).catch(()=>{});results.push({name,passed:false,error:error.message,stack:error.stack,browserErrors:errors});console.error(`FAIL ${name}: ${error.message}`)}finally{await context.close()}
 fs.writeFileSync(path.join(artifacts,'results.json'),JSON.stringify(results,null,2));
}
async function auditDropdowns(page,scope){
 scope=scope??(await page.getByRole('dialog').count()?page.getByRole('dialog'):page);
 const combos=scope.getByRole('combobox');const count=await combos.count();
 for(let index=0;index<count;index++){
  const combo=combos.nth(index);await combo.scrollIntoViewIfNeeded();const alignment=await combo.evaluate(el=>{const box=el.getBoundingClientRect(),arrow=el.querySelector('.seed-select-trigger__suffixIcon').getBoundingClientRect(),value=el.querySelector('.seed-select-trigger__value').getBoundingClientRect(),style=getComputedStyle(el);return {name:el.getAttribute('aria-label'),width:box.width,fontSize:getComputedStyle(el.querySelector('.seed-select-trigger__value')).fontSize,inset:box.right-arrow.right,padding:parseFloat(style.paddingRight),separated:value.right<=arrow.left-6,height:box.height,valueCenter:(value.top+value.bottom)/2,arrowCenter:(arrow.top+arrow.bottom)/2}});assert.ok(Math.abs(alignment.inset-alignment.padding)<1,JSON.stringify(alignment));assert.equal(alignment.separated,true,JSON.stringify(alignment));assert.ok(Math.abs(alignment.valueCenter-alignment.arrowCenter)<2,JSON.stringify(alignment));assert.ok(alignment.height>=40,JSON.stringify(alignment));
  const dialogsBefore=await page.getByRole('dialog').count();await combo.click();const list=page.getByRole('listbox');await list.waitFor();assert.equal(await list.evaluate((el,width)=>{const r=el.getBoundingClientRect();return Math.abs(r.width-width)<1&&r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight},alignment.width),true);const option=page.getByRole('option').first();await option.scrollIntoViewIfNeeded();assert.equal(await option.locator('.seed-select-item__label').evaluate(el=>getComputedStyle(el).fontSize),alignment.fontSize);assert.equal(await option.evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))}),true);await page.keyboard.press('Escape');await list.waitFor({state:'hidden'});assert.equal(await page.getByRole('dialog').count(),dialogsBefore,'Escape closes the dropdown before its parent dialog');
 }
 return count;
}
// Prepare React's renderer before fixture pages read Vite's optimized modules.
(async()=>{const entry=await globalThis.fetch(new URL('/src/main.tsx',base),{signal:globalThis.AbortSignal.timeout(15000)});if(!entry.ok)throw Error('QA app entry unavailable');await entry.text();const browser=await chromium.launch({channel:'chrome',headless:true});try{
 if(!process.env.QA_CAPTURE_ONLY){
 for(const theme of ['light','dark'])await run(browser,`App updates ${theme} save separate versions and visibility with audit history`,async page=>{
  await ready(page);await tab(page,'앱 업데이트');
  const android=page.getByRole('form',{name:'Android 업데이트 설정',exact:true}),ios=page.getByRole('form',{name:'iPhone 업데이트 설정',exact:true});
  await android.waitFor();assert.equal(await android.getByLabel('출시 버전',{exact:true}).inputValue(),'1.0.9');assert.equal(await ios.getByLabel('출시 버전',{exact:true}).inputValue(),'1.0.8');
  assert.equal(await android.getByRole('checkbox',{name:'업데이트 안내',exact:true}).isChecked(),true);assert.equal(await ios.getByRole('checkbox',{name:'업데이트 안내',exact:true}).isChecked(),false);
  await android.getByLabel('출시 버전',{exact:true}).fill('v1.0.10');await android.getByRole('button',{name:'저장',exact:true}).click();await page.getByRole('alert').filter({hasText:'버전'}).waitFor();assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
  await ios.getByLabel('출시 버전',{exact:true}).fill('1.0.11');await android.getByLabel('출시 버전',{exact:true}).fill('1.0.10');await android.getByRole('button',{name:'저장',exact:true}).click();await ready(page);
  assert.equal(await page.evaluate(()=>window.qa.writes[0].args.release_version),'1.0.10');assert.equal(await page.evaluate(()=>window.qa.writes[0].args.target_platform),'android');assert.equal(await ios.getByLabel('출시 버전',{exact:true}).inputValue(),'1.0.11');await ios.getByRole('button',{name:'변경 취소',exact:true}).click();assert.equal(await ios.getByLabel('출시 버전',{exact:true}).inputValue(),'1.0.8');
  await ios.getByRole('checkbox',{name:'업데이트 안내',exact:true}).check();await ios.getByRole('button',{name:'저장',exact:true}).click();await ready(page);assert.equal(await page.evaluate(()=>window.qa.writes[1].args.release_enabled),true);
  await android.getByRole('checkbox',{name:'업데이트 안내',exact:true}).uncheck();await android.getByRole('button',{name:'저장',exact:true}).click();await ready(page);assert.equal(await page.evaluate(()=>window.qa.writes[2].args.release_enabled),false);
  await page.getByText('최근 변경 이력',{exact:true}).click();await ready(page);await page.getByRole('table',{name:'앱 업데이트 변경 이력',exact:true}).waitFor();assert.equal(await page.locator('.app-release-history tbody tr').count(),3);
  for(const width of [1440,390,320]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.equal(await page.locator('.app-release-history tbody th').first().evaluate(el=>{const range=document.createRange();range.selectNodeContents(el.firstChild);return range.getClientRects().length;}),1,'Platform name stays on one line');await page.screenshot({path:path.join(artifacts,`app-updates-${theme}-${width}.png`),fullPage:true});}
  await page.reload();await ready(page);await android.waitFor();assert.equal(new URL(page.url()).searchParams.get('tab'),'app-updates');
 },{page:'operations',theme});
 for(const role of ['viewer','operator'])await run(browser,`App updates ${role} cannot edit release settings`,async page=>{
  await ready(page);await page.getByRole('form',{name:'Android 업데이트 설정',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'저장',exact:true}).count(),0);assert.equal(await page.getByLabel('출시 버전',{exact:true}).first().isDisabled(),true);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'operations',tab:'app-updates',role});
 await run(browser,'App updates retain failed edits, retry failed reads, and distinguish unregistered releases',async page=>{
  await ready(page);await tab(page,'앱 업데이트');const android=page.getByRole('form',{name:'Android 업데이트 설정',exact:true});await android.waitFor();await android.getByLabel('출시 버전',{exact:true}).fill('1.1.0');await page.evaluate(()=>window.qa.fail.push('admin_set_app_store_release'));await android.getByRole('button',{name:'저장',exact:true}).click();await page.getByRole('alert').filter({hasText:'저장에 실패'}).waitFor();assert.equal(await android.getByLabel('출시 버전',{exact:true}).inputValue(),'1.1.0');
  await page.evaluate(()=>window.qa.fail=['appReleases']);await page.locator('.app-release-heading').getByRole('button',{name:'새로고침',exact:true}).click();await page.getByText('QA 정보를 불러오지 못했어요 다시 시도해 주세요',{exact:true}).waitFor();assert.equal(await page.getByText('미등록',{exact:true}).count(),0);await page.evaluate(()=>window.qa.fail=[]);await page.getByRole('button',{name:'다시 불러오기',exact:true}).click();await ready(page);await android.waitFor();assert.equal(await page.getByRole('form',{name:'iPhone 업데이트 설정',exact:true}).getByText('미등록',{exact:true}).count(),1);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'operations',initial:{unregisteredRelease:true}});
 for(const theme of ['light','dark'])await run(browser,`Common modal backdrop ${theme} closes admin dialogs without treating padding or drags as outside clicks`,async page=>{
  const outside=async()=>{await page.mouse.click(8,8);await page.getByRole('dialog').waitFor({state:'hidden'});};
  await ready(page);await dataTab(page,'경기 일정');await ready(page);const modal=await openFixture(page);const bounds=await modal.boundingBox();await page.mouse.click(bounds.x+8,bounds.y+8);assert.equal(await modal.isVisible(),true);const heading=await modal.getByRole('heading').boundingBox();await page.mouse.move(heading.x+10,heading.y+10);await page.mouse.down();await page.mouse.move(8,8);await page.mouse.up();assert.equal(await modal.isVisible(),true);await outside();assert.equal(await page.locator('.fixture-row-trigger').first().evaluate(el=>el===document.activeElement),true);
  await openFixture(page,0,true);await outside();await dataTab(page,'구단 관리');await ready(page);await page.getByRole('link',{name:'FC 서울 상세 보기',exact:true}).click();await ready(page);await page.getByRole('button',{name:'테스트 선수 0',exact:true}).click();await page.getByRole('dialog').waitFor();await page.touchscreen.tap(8,8);await page.getByRole('dialog').waitFor({state:'hidden'});
  await menu(page,'운영 관리').click();await ready(page);await tab(page,'공지사항');await page.getByRole('button',{name:'공지 작성',exact:true}).click();await page.getByRole('dialog').waitFor();await outside();await page.getByRole('button',{name:'테스트 공지 0',exact:true}).click();await page.getByRole('dialog').waitFor();await outside();await tab(page,'1:1 문의');await page.getByRole('button',{name:'테스트 문의',exact:true}).click();await page.getByRole('dialog').waitFor();await outside();await tab(page,'신고 접수');await page.getByRole('button',{name:'욕설 · 비방',exact:true}).click();await page.getByRole('dialog').waitFor();await outside();
  await menu(page,'사용자').click();await ready(page);await page.locator('.member-row').first().getByRole('button').click();await page.getByRole('dialog').waitFor();await outside();await menu(page,'데이터 관리').click();await ready(page);await dataTab(page,'동기화 관리');await ready(page);await page.getByRole('button',{name:'수동 동기화',exact:true}).click();await page.getByRole('dialog',{name:'수동 동기화',exact:true}).waitFor();await outside();await dataTab(page,'서버 모니터링');await page.getByRole('button',{name:'DB 서버 재시작',exact:true}).click();await page.getByRole('dialog').waitFor();await page.emulateMedia({reducedMotion:'no-preference'});await outside();assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',theme,initial:{monitoring:true,restart:'accepted'},context:{hasTouch:true}});
 await run(browser,'Common modal backdrop and Escape stay blocked while a request is pending',async page=>{
  let release;const gate=new Promise(resolve=>{release=resolve;});let requests=0;await page.route('**/api/admin/project-restart',async route=>{requests++;await gate;await route.fulfill({status:503,json:{error:'QA 처리 실패'}});});await ready(page);await page.getByRole('button',{name:'DB 서버 재시작',exact:true}).click();const modal=page.getByRole('dialog');await modal.getByRole('button',{name:'개발 DB 재시작',exact:true}).click();await modal.getByRole('button',{name:'재시작 요청 중',exact:true}).waitFor();await page.mouse.click(8,8);await page.keyboard.press('Escape');assert.equal(await modal.isVisible(),true);assert.equal(await modal.getByRole('button',{name:'닫기',exact:true}).isDisabled(),true);release();await modal.getByRole('alert').filter({hasText:'QA 처리 실패'}).waitFor();await page.mouse.click(8,8);await modal.waitFor({state:'hidden'});assert.equal(requests,1);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',initial:{monitoring:true,restart:'accepted'}});
 await run(browser,'Retired overview URLs open server monitoring without duplicate panels',async page=>{
  await ready(page);const tabs=page.getByRole('navigation',{name:'관리 항목',exact:true});assert.equal(await tabs.getByRole('button',{name:'전체 현황',exact:true}).count(),0);await page.getByRole('heading',{name:'서버 모니터링',exact:true}).waitFor();assert.equal(await page.getByRole('heading',{name:'예약 작업',exact:true}).count(),0);assert.equal(await page.getByRole('heading',{name:'다가오는 경기',exact:true}).count(),0);assert.equal(await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='dataSummary'||(row.name==='fixtures'&&row.args?.upcoming)).length),0);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'overview',initial:{monitoring:true}});
 await run(browser,'Data tabs keep navigation, monitoring, filters and loaded summaries mounted without refetching',async page=>{
  const monitoring=[];page.on('request',request=>{if(new URL(request.url()).pathname==='/api/admin/system-metrics')monitoring.push(request.postDataJSON().range);});
  await ready(page);assert.equal(await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='catalogue').length),0,'Football data stays lazy until a tools tab is opened');
  await select(page,'자원 조회 기간','최근 6시간');await ready(page);await page.evaluate(()=>{window.cachedDataNavigation=document.querySelector('.management-workspace > .workspace-toolbar');window.cachedMonitoring=document.querySelector('.system-workspace');window.cachedResourceCards=document.querySelector('.system-resources');});
  await dataTab(page,'구단 관리');await ready(page);assert.equal(await page.evaluate(()=>window.cachedDataNavigation===document.querySelector('.management-workspace > .workspace-toolbar')),true,'The navigation is shared across monitoring and tools');
  await select(page,'리그','K리그 2');await ready(page);await page.evaluate(()=>{window.cachedDataTools=document.querySelector('.data-tools-content');window.cachedDataSummary=document.querySelector('.data-tools-content .workspace-stats');});const before=await page.evaluate(()=>window.qa.reads);const requests=monitoring.length;
  for(let index=0;index<2;index++){
   await dataTab(page,'서버 모니터링');assert.equal(await page.evaluate(()=>window.cachedMonitoring===document.querySelector('.system-workspace')&&window.cachedResourceCards===document.querySelector('.system-resources')),true);assert.equal(await page.getByRole('combobox',{name:'자원 조회 기간: 최근 6시간',exact:true}).count(),1);assert.equal(await page.locator('[aria-busy="true"]:visible').count(),0);
   await dataTab(page,'구단 관리');assert.equal(await page.evaluate(()=>window.cachedDataTools===document.querySelector('.data-tools-content')&&window.cachedDataSummary===document.querySelector('.data-tools-content .workspace-stats')),true);assert.equal(await page.getByRole('combobox',{name:'리그: K리그 2',exact:true}).count(),1);assert.equal(await page.locator('[aria-busy="true"]:visible').count(),0);assert.deepEqual(await page.evaluate(()=>window.qa.reads),before);assert.equal(monitoring.length,requests);
  }
  await page.locator('.data-section-heading').getByRole('button',{name:'새로고침',exact:true}).click();await ready(page);assert.equal(await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='catalogue').length),before.filter(row=>row.name==='catalogue').length+1);assert.equal(monitoring.length,requests);
  await dataTab(page,'서버 모니터링');await page.locator('.system-heading').getByRole('button',{name:'새로고침',exact:true}).click();await ready(page);assert.equal(monitoring.length,requests+1);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',initial:{monitoring:true}});
 await run(browser,'Data tab pending reads complete once while monitoring is visible',async page=>{
  await ready(page);
  await dataTab(page,'구단 관리');
  await readStarted(page,'catalogue');
  await readStarted(page,'clubPlayers');
  await onlyPageSpinner(page,'데이터 관리 불러오는 중');
  await dataTab(page,'서버 모니터링');
  assert.equal(await page.locator('.system-resources').isVisible(),true);
  await releaseRead(page,'catalogue');
  await releaseRead(page,'clubPlayers');
  await page.waitForFunction(()=>{
   const stats=[...document.querySelectorAll('.data-tools-content .workspace-stat')];
   return stats.length===4&&stats.every(el=>{
    const value=el.querySelector('strong')?.textContent.trim();
    return Boolean(value)&&value!=='—'&&el.getAttribute('aria-busy')!=='true';
   });
  });
  const reads=await page.evaluate(()=>{
   window.cachedPendingTools=document.querySelector('.data-tools-content');
   return window.qa.reads;
  });
  await dataTab(page,'구단 관리');
  assert.equal(await page.evaluate(()=>window.cachedPendingTools===document.querySelector('.data-tools-content')),true);
  assert.equal(await page.locator('main .loading-spinner:visible').count(),0);
  assert.deepEqual(await page.evaluate(()=>window.qa.reads),reads);
  assert.deepEqual(reads.filter(row=>['catalogue','clubPlayers','fixtures'].includes(row.name)).map(row=>row.name).sort(),['catalogue','clubPlayers']);
 },{page:'data',initial:{monitoring:true,heldReads:['catalogue','clubPlayers']}});
 await run(browser,'Users cache is lazy and retains filters and pages across menus',async page=>{
  await ready(page);const reads=()=>page.evaluate(()=>Object.fromEntries(['catalogue','members','memberActivity'].map(name=>[name,window.qa.reads.filter(row=>row.name===name).length])));
  assert.deepEqual(await reads(),{catalogue:0,members:0,memberActivity:0});
  await menu(page,'사용자').click();await ready(page);await page.getByRole('searchbox',{name:'닉네임 · 사용자 ID 검색',exact:true}).fill('팬');await page.getByRole('button',{name:'2페이지',exact:true}).click();
  await page.evaluate(()=>window.cachedUsers=document.querySelector('.users-workspace'));const row=await page.locator('.member-row').first().textContent();assert.equal(await page.locator('.member-row').count(),5);
  for(const section of ['운영 관리','대시보드']){await menu(page,section).click();await ready(page);const beforeReturn=await reads();await menu(page,'사용자').click();await ready(page);assert.deepEqual(await reads(),beforeReturn);assert.equal(await page.evaluate(()=>window.cachedUsers===document.querySelector('.users-workspace')),true);assert.equal(await page.getByRole('searchbox',{name:'닉네임 · 사용자 ID 검색',exact:true}).inputValue(),'팬');assert.equal(await page.locator('.member-row').first().textContent(),row);}
  const loaded=await reads();assert.equal(loaded.members,1);assert.equal(loaded.memberActivity,1);assert.equal(await page.locator('.users-workspace').getByRole('button',{name:'새로고침',exact:true}).count(),0);
 });
 await run(browser,'Users pending reads finish once while another menu is active',async page=>{
  await ready(page);await page.evaluate(()=>window.qa.delay=500);await menu(page,'사용자').click();await page.waitForFunction(()=>window.qa.reads.some(row=>row.name==='memberActivity'));await menu(page,'운영 관리').click();await ready(page);await menu(page,'사용자').click();await ready(page);assert.equal(await page.locator('.member-row').count(),15);assert.equal(await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='members').length),1);assert.equal(await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='memberActivity').length),1);
 });
 await run(browser,'Users show one stable spinner on first load and keep the cached list visible on return',async(page,context)=>{
  await ready(page);
  const beforeLoading=await animationCount(page);
  const release=await holdModule(context,'UsersWorkspace');
  const spinner=page.getByRole('status',{name:'사용자 목록 불러오는 중',exact:true});
  const widths=[1440,390,320];
  const spinnerPositions=async()=>{
   const positions=[];
   for(const width of widths){
    await page.setViewportSize({width,height:1000});
    const box=await spinner.boundingBox();
    assert.ok(box,`Spinner is visible at ${width}px`);
    positions.push(box.y);
   }
   return positions;
  };
  await menu(page,'사용자').click();
  try{
   await onlyPageSpinner(page,'사용자 목록 불러오는 중');
   assert.notEqual(await spinner.locator('.spinner-icon').evaluate(el=>getComputedStyle(el).animationName),'none');
   assert.equal(await spinner.locator('.spinner-icon').getAttribute('stroke-width'),'3.5');
   const before=await spinnerPositions();
   release();
   await readStarted(page,'memberActivity');
   await onlyPageSpinner(page,'사용자 목록 불러오는 중');
   const after=await spinnerPositions();
   widths.forEach((width,index)=>assert.ok(Math.abs(before[index]-after[index])<=1,`Spinner stays in place at ${width}px`));
   await releaseRead(page,'catalogue');
   await releaseRead(page,'members');
   await onlyPageSpinner(page,'사용자 목록 불러오는 중');
   assert.equal(await page.locator('.users-workspace .workspace-stats:visible,.member-row:visible').count(),0);
   assert.equal(await page.getByRole('searchbox',{name:'닉네임 · 사용자 ID 검색',exact:true}).count(),0);
   assert.equal(await page.getByRole('button',{name:'구단별 가입 현황',exact:true}).count(),0);
   assert.equal(await animationCount(page),beforeLoading);
   await releaseRead(page,'memberActivity');
  }finally{release();}
  await ready(page);assert.equal(await page.locator('.member-row').count(),15);
  const users=page.locator('.users-workspace');
  await assertContentReveal(page,users);
  assert.equal(await animationCount(page),beforeLoading+1);
  await menu(page,'대시보드').click();await menu(page,'사용자').click();
  assert.equal(await spinner.count(),0);
  assert.equal(await page.locator('.member-row:visible').count(),15);
  assert.equal(await page.locator('#dashboard-main').evaluate(el=>Number(getComputedStyle(el).opacity)),1);
  await assertContentReveal(page,users);
  assert.equal(await animationCount(page),beforeLoading+1);
 },{captureAnimations:true,context:{viewport:{width:390,height:1000},reducedMotion:'no-preference'},initial:{heldReads:['catalogue','members','memberActivity']}});
 await run(browser,'Users cached detail closes on history navigation and stays closed on return',async page=>{
  await ready(page);await menu(page,'사용자').click();await ready(page);await page.getByRole('button',{name:'테스트 팬 00',exact:true}).click();await page.getByRole('dialog').waitFor();await page.goBack();await page.getByRole('heading',{name:'대시보드',level:1,exact:true}).waitFor();assert.equal(await page.getByRole('dialog').count(),0);await page.goForward();await page.getByRole('heading',{name:'사용자',level:1,exact:true}).waitFor();assert.equal(await page.getByRole('dialog').count(),0);assert.equal(await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='members').length),1);
 });
 await run(browser,'Operations shows one first-view spinner until counts and community reads finish',async(page,context)=>{
  await ready(page);
  const beforeLoading=await animationCount(page);
  const releaseModule=await holdModule(context,'OperationsWorkspace');
  await menu(page,'운영 관리').click();
  try{
   await onlyPageSpinner(page,'운영 관리 불러오는 중');
   releaseModule();
   await readStarted(page,'activity');
   await onlyPageSpinner(page,'커뮤니티 불러오는 중');
   await releaseRead(page,'operationCounts');
   await onlyPageSpinner(page,'커뮤니티 불러오는 중');
   assert.equal(await page.locator('.workspace-stats:visible,.community-table:visible').count(),0);
   assert.equal(await animationCount(page),beforeLoading);
   await releaseRead(page,'activity');
  }finally{releaseModule();}
  const table=page.locator('.community-table');
  await table.locator('tbody tr').first().waitFor();
  const stats=page.locator('.workspace-stats:visible');
  assert.equal(await stats.count(),1);
  await assertContentReveal(page,table);
  await assertContentReveal(page,stats);
  const afterLoading=await animationCount(page);
  await page.getByRole('searchbox').fill('제목 1');
  await ready(page);
  await page.getByRole('button',{name:'커뮤니티 제목 1',exact:true}).waitFor();
  await page.getByRole('button',{name:'커뮤니티 제목 0',exact:true}).waitFor({state:'hidden'});
  assert.equal(await page.getByRole('searchbox').inputValue(),'제목 1');
  assert.equal(await table.isVisible(),true);
  assert.equal(await page.locator('main .loading-spinner:visible').count(),0);
  assert.equal(await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='operationCounts').length),1);
  await assertContentReveal(page,table);
  await assertContentReveal(page,stats);
  assert.equal(await animationCount(page),afterLoading);
 },{captureAnimations:true,context:{reducedMotion:'no-preference'},initial:{heldReads:['activity','operationCounts']}});
 await run(browser,'Data shows one first-view spinner until monitoring responds and retains cached resources',async(page,context)=>{
  await ready(page);
  const beforeLoading=await animationCount(page);
  const releaseModule=await holdModule(context,'DataWorkspace');
  const {promise,resolve}=Promise.withResolvers();
  let requests=0;
  await page.route(`${base}/api/admin/system-metrics`,async route=>{
   requests++;
   await promise;
   await route.fulfill({json:monitoringFixture(true,route.request().postDataJSON().range)});
  });
  const request=page.waitForRequest(`${base}/api/admin/system-metrics`);
  await menu(page,'데이터 관리').click();
  try{
   await onlyPageSpinner(page,'데이터 관리 불러오는 중');
   releaseModule();
   await request;
   await onlyPageSpinner(page,'데이터 관리 불러오는 중');
   assert.equal(await page.locator('.data-navigation').isVisible(),true);
   assert.equal(await page.getByRole('heading',{name:'서버 모니터링',exact:true}).count(),0);
   assert.equal(await page.locator('.system-resources:visible').count(),0);
   assert.equal(await animationCount(page),beforeLoading);
  }finally{releaseModule();resolve();}
  const resources=page.locator('.system-resources');
  await resources.waitFor();
  await assertContentReveal(page,resources);
  assert.equal(await animationCount(page),beforeLoading+1);
  await page.evaluate(()=>{window.firstDataResources=document.querySelector('.system-resources');});
  await dataTab(page,'구단 관리');
  await readStarted(page,'clubPlayers');
  await onlyPageSpinner(page,'데이터 관리 불러오는 중');
  assert.equal(await animationCount(page),beforeLoading+1);
  await releaseRead(page,'clubPlayers');
  const teams=page.getByRole('heading',{name:/^구단 목록/});
  await teams.waitFor();
  await assertContentReveal(page,teams);
  const afterLoading=await animationCount(page);
  await dataTab(page,'서버 모니터링');
  assert.equal(await resources.isVisible(),true);
  assert.equal(await resources.evaluate(el=>el===window.firstDataResources),true);
  assert.equal(await page.locator('main .loading-spinner:visible').count(),0);
  await assertContentReveal(page,resources);
  assert.equal(requests,1);
  await dataTab(page,'구단 관리');
  await assertContentReveal(page,teams);
  assert.equal(await animationCount(page),afterLoading);
 },{captureAnimations:true,context:{reducedMotion:'no-preference'},initial:{monitoring:true,heldReads:['clubPlayers']}});
 for(const theme of ['light','dark'])await run(browser,`Storage usage ${theme} displays only automatically collected capacities without change history`,async page=>{
  await ready(page);const section=page.locator('.system-billing-section'),panel=section.locator('.system-billing-panel');await panel.waitFor();await section.getByText('자동 수집',{exact:true}).waitFor();assert.equal(await section.getByRole('link',{name:'Supabase 사용량 페이지',exact:true}).getAttribute('href'),'https://example.test/qa-billing');assert.equal(await panel.locator('.system-billing-item').count(),2);assert.equal(await panel.locator('.system-billing-period').count(),0);
  assert.equal(await panel.getByRole('heading',{name:'Supabase Pro 사용량',exact:true}).count(),0);await section.getByRole('heading',{name:'Supabase Pro 사용량',exact:true}).waitFor();assert.equal(await panel.locator('.system-note').count(),0);assert.equal(await page.locator('.system-facts').count(),0);
  assert.deepEqual(await panel.locator('.system-billing-item h3').allTextContents(),['DB 저장 용량','파일 저장 공간']);
  const database=panel.getByRole('meter',{name:'DB 저장 용량 사용률',exact:true});assert.equal(await database.getAttribute('aria-valuetext'),'536.9MB / 8GB · 6.71%');const files=panel.getByRole('meter',{name:'파일 저장 공간 사용률',exact:true});assert.equal(await files.getAttribute('aria-valuetext'),'42.9MB / 100GB · 0.04%');assert.equal(await files.locator('span').getAttribute('data-level'),'normal');
  for(const text of ['상태 변경 기록','과금 사용량','수동 확인 기록','프로젝트 API 사용량'])assert.equal(await page.getByText(text,{exact:true}).count(),0);
  for(const width of [1440,768,390,320]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.equal(await panel.evaluate(el=>el.scrollWidth>el.clientWidth),false);if(width===1440||width===390)await section.screenshot({path:path.join(artifacts,`storage-usage-${theme}-${width}.png`)});}assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',theme,initial:{monitoring:'billing'}});

 for(const scenario of ['capacity-missing','capacity-zero','capacity-stale','capacity-over'])await run(browser,`Capacity usage ${scenario} never fabricates a current value`,async page=>{
  await ready(page);const panel=page.locator('.system-billing-panel');await panel.waitFor();
  await page.locator('.system-billing-section').getByText(['capacity-zero','capacity-over'].includes(scenario)?'자동 수집':'저장 용량 확인 필요',{exact:true}).waitFor();
  if(scenario==='capacity-zero'){const files=panel.getByRole('meter',{name:'파일 저장 공간 사용률',exact:true});assert.equal(await files.getAttribute('aria-valuenow'),'0');assert.equal(await files.getAttribute('aria-valuetext'),'0B / 100GB · 0%');}
  else if(scenario==='capacity-over'){const files=panel.getByRole('meter',{name:'파일 저장 공간 사용률',exact:true});assert.equal(await files.getAttribute('aria-valuenow'),'100');assert.equal(await files.getAttribute('aria-valuetext'),'110GB / 100GB · 110%');assert.equal(await files.locator('span').getAttribute('data-level'),'critical');assert.equal(await files.locator('span').evaluate(el=>el.style.width),'100%');}
  else{for(const label of ['DB 저장 용량','파일 저장 공간']){const unknown=panel.getByRole('img',{name:`${label} 사용률 확인 불가`,exact:true});assert.equal(await unknown.getAttribute('aria-valuenow'),null);assert.equal(await unknown.locator('span').count(),0);}}
  assert.equal(await panel.locator('.system-billing-item').count(),2);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',initial:{monitoring:scenario}});
 for(const theme of ['light','dark'])await run(browser,`Resource chart hover ${theme} reports plotted averages with keyboard access and keeps tooltips inside narrow charts`,async page=>{
  await ready(page);const chart=page.locator('.system-chart'),svg=chart.getByRole('img'),tooltip=chart.getByRole('tooltip');await svg.waitFor();await svg.scrollIntoViewIfNeeded();assert.equal(await svg.evaluate(el=>getComputedStyle(el).cursor),'default');let bounds=await svg.boundingBox();await page.mouse.move(bounds.x+bounds.width*.988,bounds.y+bounds.height*.7);await tooltip.waitFor();assert.deepEqual(await tooltip.locator('dd').allTextContents(),['24%','55%']);assert.equal(await page.locator('.system-resource').filter({has:page.getByRole('heading',{name:'메모리',exact:true})}).locator('strong').textContent(),'80%');await page.mouse.move(0,0);await tooltip.waitFor({state:'hidden'});
  await svg.focus();await tooltip.waitFor();await page.keyboard.press('ArrowLeft');assert.equal(await svg.evaluate(el=>getComputedStyle(el).outlineWidth),'2px');assert.deepEqual(await tooltip.locator('dd').allTextContents(),['22.8%','50%']);await page.keyboard.press('Home');assert.deepEqual(await tooltip.locator('dd').allTextContents(),['18%','30%']);await page.keyboard.press('End');assert.deepEqual(await tooltip.locator('dd').allTextContents(),['24%','55%']);await page.keyboard.press('Escape');await tooltip.waitFor({state:'hidden'});
  for(const width of [1440,390,320]){await page.setViewportSize({width,height:1000});await svg.scrollIntoViewIfNeeded();bounds=await svg.boundingBox();await page.mouse.move(bounds.x+bounds.width*.988,bounds.y+bounds.height*.7);await page.mouse.click(bounds.x+bounds.width*.988,bounds.y+bounds.height*.7);assert.equal(await svg.evaluate(el=>getComputedStyle(el).outlineStyle),'none');assert.equal(await svg.getAttribute('data-keyboard-focus'),null);await tooltip.waitFor().catch(error=>{throw new Error(`${width}px hover at ${JSON.stringify(bounds)}: ${error.message}`);});const box=await tooltip.boundingBox();assert.ok(box.x>=bounds.x-1&&box.x+box.width<=bounds.x+bounds.width+1,'Tooltip stays within graph');assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);if(width!==320)await chart.screenshot({path:path.join(artifacts,`resource-hover-${theme}-${width}.png`)});}
  await page.mouse.move(0,0);await tooltip.waitFor({state:'hidden'});await select(page,'자원 조회 기간','최근 6시간');await ready(page);assert.equal(await tooltip.count(),0);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',theme,initial:{monitoring:'averages'}});
 for(const theme of ['light','dark'])await run(browser,`Resource chart ${theme} uses time gaps and keeps axis labels below the plot`,async page=>{
  await ready(page);const chart=page.locator('.system-chart');await chart.waitFor();assert.equal(await chart.locator('.system-chart-cpu').getAttribute('d').then(d=>(d.match(/M/g)||[]).length),4);
  assert.equal(await chart.locator('.system-chart-gap').count(),2);assert.equal(await chart.getByText('5분 평균',{exact:true}).count(),1);
  const svg=await chart.getByRole('img').boundingBox(),times=await chart.locator('.system-chart-times').boundingBox();assert.ok(times.y>=svg.y+svg.height+8,'Time labels have their own row');
  assert.equal(await chart.locator('.system-dot-cpu').first().getAttribute('cy'),'208');for(const label of await chart.locator('.system-chart-times time').allTextContents())assert.match(label,/^\d{2}:\d{2}$/);
  const plot=chart.getByRole('img');await plot.scrollIntoViewIfNeeded();const box=await plot.boundingBox(),tooltip=chart.getByRole('tooltip');await page.mouse.move(box.x+box.width*.256,box.y+100);await tooltip.waitFor();assert.deepEqual(await tooltip.locator('dd').allTextContents(),['0%','50%']);await page.mouse.move(box.x+box.width*(12+16/60*976)/1000,box.y+100);await tooltip.waitFor();assert.deepEqual(await tooltip.locator('dd').allTextContents(),['기록 없음','50%']);await page.mouse.move(box.x+box.width*.5,box.y+100);await tooltip.waitFor({state:'hidden'});await page.mouse.move(box.x+box.width*.05,box.y+100);await tooltip.waitFor({state:'hidden'});await page.mouse.move(0,0);
  for(const width of [1440,390,320]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);if(width!==320)await chart.screenshot({path:path.join(artifacts,`resource-chart-${theme}-${width}.png`)});}
 },{page:'data',theme,initial:{monitoring:'gaps'}});

 for(const theme of ['light','dark'])await run(browser,`Resource chart ${theme} distinguishes failed scrapes from measured lines`,async page=>{
  await ready(page);const chart=page.locator('.system-chart');await chart.waitFor();
  assert.equal(await chart.locator('.system-chart-gap').count(),1);assert.equal(await chart.getByText('수집 중단',{exact:true}).count(),1);
  for(const field of ['cpu','memory'])assert.equal((await chart.locator(`.system-chart-${field}`).getAttribute('d')).match(/M/g).length,2);
  await chart.screenshot({path:path.join(artifacts,`resource-outage-${theme}.png`)});
 },{page:'data',theme,initial:{monitoring:'outage'}});

 for(const theme of ['light','dark'])await run(browser,`Resource chart ${theme} shows both series on a five-minute basis`,async page=>{
  await ready(page);const chart=page.locator('.system-chart');await chart.waitFor();
  assert.equal(await chart.getByText('5분 평균',{exact:true}).count(),1);
  assert.match(await chart.locator('.system-chart-memory').getAttribute('d'),/L988\.00,100\.20$/);
  assert.equal(await page.locator('.system-resource').filter({has:page.getByRole('heading',{name:'메모리',exact:true})}).locator('strong').textContent(),'80%');
  assert.equal(await chart.locator('.system-chart-gap').count(),0);
  await chart.screenshot({path:path.join(artifacts,`resource-averages-${theme}.png`)});
 },{page:'data',theme,initial:{monitoring:'averages'}});

 for(const theme of ['light','dark'])await run(browser,`Resource chart ${theme} selects hours and days with adaptive averages and keyboard controls`,async page=>{
  const requests=[];page.on('request',request=>{if(new URL(request.url()).pathname==='/api/admin/system-metrics')requests.push(request.postDataJSON().range);});
  await ready(page);const chart=page.locator('.system-chart');await chart.waitFor();
  for(const [range,label,average,duration] of [['6h','최근 6시간','5분 평균',21600000],['24h','최근 24시간','15분 평균',86400000],['7d','최근 7일','1시간 평균',604800000],['1h','최근 1시간','5분 평균',3600000]]){
   await select(page,'자원 조회 기간',label);await ready(page);await chart.getByRole('img',{name:new RegExp(`^${label}`)}).waitFor();
   assert.equal(await chart.getByText(average,{exact:true}).count(),1);assert.equal(await chart.locator('.system-chart-gap').count(),1);assert.equal(requests.at(-1),range);
   const times=await chart.locator('.system-chart-times time').evaluateAll(elements=>elements.map(element=>element.dateTime));assert.equal(Date.parse(times.at(-1))-Date.parse(times[0]),duration);
   for(const width of [1440,390,320]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);if(width!==320&&range!=='1h')await chart.screenshot({path:path.join(artifacts,`resource-period-${range}-${theme}-${width}.png`)});}
  }
  const combo=chart.getByRole('combobox');await combo.focus();await page.keyboard.press('ArrowDown');await page.keyboard.press('End');await page.keyboard.press('Enter');await ready(page);await chart.getByRole('img',{name:/^최근 7일/}).waitFor();
  assert.equal(requests.at(-1),'7d');assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',theme,initial:{monitoring:'periods'}});

 await run(browser,'Monitoring storage problems use the common Toast and retain measured current values',async page=>{
  await ready(page);await page.getByRole('alert').filter({hasText:'이력을 저장하지 못했어요'}).waitFor();
  assert.equal(await page.locator('.system-resource').filter({has:page.getByRole('heading',{name:'메모리',exact:true})}).locator('strong').textContent(),'50%');
 },{page:'data',initial:{monitoring:'storage-error'}});

 await run(browser,'Resource chart range failures stay errors and retry the selected period',async page=>{
  await ready(page);let fail=true;
  await page.route('**/api/admin/system-metrics',route=>route.request().postDataJSON().range==='7d'&&fail?route.fulfill({status:503,json:{error:'QA unavailable'}}):route.fallback());
  await select(page,'자원 조회 기간','최근 7일');await ready(page);const chart=page.locator('.system-chart');
  await chart.getByText('모니터링 연결을 확인할 수 없어요 마지막 수집 시각을 확인해 주세요',{exact:true}).waitFor();assert.equal(await chart.getByText('이 기간에 수집된 자원 기록이 없어요',{exact:true}).count(),0);assert.equal(await chart.getByRole('img').count(),0);
  fail=false;await chart.getByRole('button',{name:'다시 불러오기',exact:true}).click();await ready(page);await chart.getByRole('img',{name:/^최근 7일/}).waitFor();
 },{page:'data',initial:{monitoring:'periods'}});

 await run(browser,'Monitoring SQLite and sidecar files cannot be downloaded from the dev server',async(page,context)=>{
  const entry=await(await context.request.get(base)).text();
  for(const pathName of ['/.data/system-metrics.sqlite','/.data/system-metrics.sqlite-wal',`/@fs${process.cwd()}/.data/system-metrics.sqlite`]){
   const response=await context.request.get(`${base}${pathName}`);if([403,404].includes(response.status()))continue;
   assert.equal(response.status(),200,`${pathName}: unexpected status`);assert.match(response.headers()['content-type']??'',/^text\/html\b/);
   assert.ok(await response.text()===entry,`${pathName}: must return only the SPA entry when the file is absent`);
  }
 },{page:'data',initial:{monitoring:true}});

 for(const theme of ['light','dark'])await run(browser,`Database restart ${theme} confirms production target, cancels safely and sends one acknowledged request`,async page=>{
  await ready(page);await page.getByRole('heading',{name:'서버 모니터링',exact:true}).waitFor();const shapes=await page.locator('.system-heading .admin-icon-button').evaluateAll(elements=>elements.map(element=>{const style=getComputedStyle(element);return [style.width,style.height,style.padding,style.border,style.borderRadius,style.backgroundColor,style.color,element.querySelector('svg')?.getAttribute('width')];}));assert.equal(shapes.length,2);assert.deepEqual(shapes[0],shapes[1]);assert.deepEqual(shapes[0].slice(0,2),['44px','44px']);const button=page.getByRole('button',{name:'DB 서버 재시작',exact:true});assert.equal(await button.locator('svg.lucide-power').count(),1);assert.equal(await button.evaluate(el=>el.textContent),'');
  await page.emulateMedia({reducedMotion:'no-preference'});await button.hover();await page.waitForFunction(()=>{const el=document.querySelector('.system-restart-button');return getComputedStyle(el).transform==='matrix(0.94, 0, 0, 0.94, 0, 0)'});assert.equal(await button.evaluate(el=>getComputedStyle(el).cursor),'pointer');await page.locator('.system-heading').screenshot({path:path.join(artifacts,`database-restart-button-${theme}.png`)});
  await page.emulateMedia({reducedMotion:'reduce'});assert.equal(await button.evaluate(el=>getComputedStyle(el).transform),'none');await button.click();const dialog=page.getByRole('dialog',{name:'DB 서버를 재시작할까요?',exact:true});
  await dialog.getByText('운영 Supabase DB 서버',{exact:true}).waitFor();assert.equal(await dialog.locator('code').count(),0);const actions=dialog.locator('.dialog-actions');assert.equal(await actions.evaluate(el=>getComputedStyle(el).gap),'12px');assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
  const actionGap=await actions.evaluate(el=>{const [cancel,restart]=el.querySelectorAll('button');return restart.getBoundingClientRect().left-cancel.getBoundingClientRect().right;});assert.equal(actionGap,12);
  await dialog.getByRole('button',{name:'취소',exact:true}).click();await dialog.waitFor({state:'hidden'});assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
  await button.focus();await page.keyboard.press('Enter');await dialog.waitFor();await dialog.screenshot({path:path.join(artifacts,`database-restart-${theme}.png`)});await dialog.getByRole('button',{name:'운영 DB 재시작',exact:true}).click();
  const pending=dialog.getByRole('button',{name:'재시작 요청 중',exact:true});await pending.waitFor();assert.equal(await pending.isDisabled(),true);assert.equal(await dialog.getByRole('button',{name:'닫기',exact:true}).isDisabled(),true);
  await dialog.waitFor({state:'hidden'});await page.getByRole('alert').filter({hasText:'재시작 요청을 보냈어요'}).waitFor();
  const writes=await page.evaluate(()=>window.qa.writes);assert.equal(writes.length,1);assert.equal(writes[0].body.environment,'production');assert.equal(writes[0].body.confirmed,true);assert.equal(writes[0].body.projectRef,'a'.repeat(20));assert.match(writes[0].body.requestId,/^[0-9a-f-]{36}$/);assert.equal(await button.isDisabled(),true);
 },{page:'data',theme,initial:{monitoring:true,restart:'accepted',environment:'production'}});

 await run(browser,'Database restart without a Management token displays setup and never submits',async page=>{
  await ready(page);await page.getByRole('button',{name:'DB 서버 재시작',exact:true}).click();const dialog=page.getByRole('dialog');await dialog.getByText('재시작 연결 설정이 필요해요',{exact:true}).waitFor();assert.equal(await dialog.getByRole('button',{name:'개발 DB 재시작',exact:true}).isDisabled(),true);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);await closeDialog(page);
 },{page:'data',initial:{monitoring:true}});

 await run(browser,'Database restart is hidden for viewers',async page=>{
  await ready(page);assert.equal(await page.getByRole('button',{name:'DB 서버 재시작',exact:true}).count(),0);
 },{page:'data',role:'viewer',initial:{monitoring:true,restart:'accepted'}});

 await run(browser,'Database restart failure Toast remains operable in the modal and preserves its request ID',async page=>{
  await ready(page);await page.getByRole('button',{name:'DB 서버 재시작',exact:true}).click();const dialog=page.getByRole('dialog');await dialog.getByRole('button',{name:'개발 DB 재시작',exact:true}).click();await dialog.getByRole('alert').filter({hasText:'QA 재시작 요청을 처리하지 못했어요'}).waitFor();await dialog.getByRole('button',{name:'알림 닫기',exact:true}).click();await dialog.getByRole('button',{name:'개발 DB 재시작',exact:true}).click();await dialog.getByRole('alert').waitFor();const writes=await page.evaluate(()=>window.qa.writes);assert.equal(writes.length,2);assert.equal(writes[0].body.requestId,writes[1].body.requestId);await closeDialog(page);
 },{page:'data',initial:{monitoring:true,restart:'error'}});

 await run(browser,'Database restart uncertain results never claim completion and prevent immediate retry',async page=>{
  await ready(page);await page.getByRole('button',{name:'DB 서버 재시작',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'개발 DB 재시작',exact:true}).click();await page.getByRole('alert').filter({hasText:'처리 결과를 확인할 수 없어요'}).waitFor();assert.equal(await page.getByRole('button',{name:'DB 서버 재시작',exact:true}).isDisabled(),true);assert.equal(await page.evaluate(()=>window.qa.writes.length),1);
 },{page:'data',initial:{monitoring:true,restart:'unknown'}});

 await run(browser,'Database restart connection loss keeps the request ID and shows a plain-language warning',async page=>{
  await ready(page);const requests=[];
  await page.route('**/api/admin/project-restart',route=>{requests.push(route.request().postDataJSON());return requests.length===1?route.abort():route.fulfill({status:202,json:{status:'unknown',cooldownUntil:new Date(Date.now()+300000).toISOString(),message:'재시작 요청의 처리 결과를 확인할 수 없어요 모니터링을 확인하고 중복 요청을 피해주세요'}});});
  await page.getByRole('button',{name:'DB 서버 재시작',exact:true}).click();const dialog=page.getByRole('dialog');await dialog.getByRole('button',{name:'개발 DB 재시작',exact:true}).click();await dialog.getByRole('alert').filter({hasText:'전송 결과를 확인할 수 없어요'}).waitFor();
  await dialog.getByRole('button',{name:'개발 DB 재시작',exact:true}).click();await dialog.waitFor({state:'hidden'});assert.equal(requests.length,2);assert.equal(requests[0].requestId,requests[1].requestId);assert.equal(await page.getByRole('button',{name:'DB 서버 재시작',exact:true}).isDisabled(),true);
 },{page:'data',initial:{monitoring:true,restart:'accepted'}});

 await run(browser,'Dashboard metrics, chart keyboard controls and scheduled jobs',async page=>{
  await ready(page);assert.deepEqual(await page.locator('.metric-heading h2').allTextContents(),['전체 사용자','커뮤니티','직관 인증','1:1 문의']);assert.equal(await page.locator('.metric-value .visually-hidden').allTextContents().then(v=>v.join(',')),'20,123,42,2');
  const period=page.getByRole('combobox',{name:'이용 추이 기간: 최근 7일',exact:true});await period.focus();await page.keyboard.press('ArrowDown');await page.keyboard.press('End');await page.keyboard.press('Enter');assert.equal(await page.getByRole('combobox',{name:'이용 추이 기간: 최근 30일',exact:true}).count(),1);assert.equal(await page.locator('.line-day').count(),30);
  const sync=page.locator('.sync-panel');
  const heading=sync.getByRole('heading',{name:'예약 작업',exact:true});
  const summary=sync.getByRole('group',{name:'예약 작업 요약',exact:true});
  await heading.waitFor();
  await summary.getByText('오류 2개',{exact:true}).waitFor();
  assert.equal(await sync.getByRole('searchbox').count(),0);assert.equal(await sync.getByRole('combobox').count(),0);
  const list=sync.getByRole('list',{name:'예약 작업 목록',exact:true});
  const rows=list.getByRole('listitem');
  assert.equal(await rows.count(),7);
  const statuses=await rows.locator('.dashboard-cron-status .seed-badge__label').allTextContents();
  assert.deepEqual(statuses,['오류','오류','주의','주의','정상','정상','정상']);
  const names=await rows.locator('.dashboard-cron-job-name button').allTextContents();
  assert.deepEqual(names.slice(0,4),['경기 후 데이터 갱신','서버 자원 수집','선수단 재시도','구단 시즌 통계']);
  assert.equal(await rows.nth(1).getAttribute('title'),'최근 서버 자원 수집에서 연결 실패를 기록했어요');
  assert.equal(await rows.nth(2).getAttribute('title'),'자동 실행이 꺼져 있어요');
  const totals=summary.locator(':scope > *');
  assert.deepEqual((await totals.allTextContents()).map(value=>value.replace(/\s+/g,' ').trim()),['오류 2개','주의 2개']);
  assert.deepEqual(await totals.evaluateAll(nodes=>nodes.map(node=>node.tagName)),['SPAN','SPAN']);
  assert.equal(await summary.locator('svg').count(),0);
  assert.ok(await summary.evaluate(el=>[el,...el.children].every(node=>{
   const css=getComputedStyle(node);
   return css.backgroundColor==='rgba(0, 0, 0, 0)'&&css.backgroundImage==='none';
  })), 'summary renders without background tiles');
  const squadRows=rows.filter({has:page.getByRole('button',{name:'구단 선수단 예약 작업 정보',exact:true})});
  assert.equal(await squadRows.count(),2);
  assert.equal(await rows.locator('.dashboard-cron-schedule').count(),0);
  assert.equal(await rows.getByText('예약 주기',{exact:true}).count(),0);
  const cadences=[];
  for(const trigger of await squadRows.getByRole('button').all()){
   await trigger.click();
   const modal=page.getByRole('dialog',{name:'구단 선수단',exact:true});
   const cadence=modal.getByText('조회 주기',{exact:true});
   await cadence.waitFor();
   cadences.push(await cadence.locator('..').locator('dd').textContent());
   await closeDialog(page);
  }
  assert.deepEqual(cadences.sort(),['매분','매일 04시 10분']);
  const delayed=rows.filter({has:page.getByRole('button',{name:'경기 후 데이터 갱신 예약 작업 정보',exact:true})});
  const descriptions=await delayed.getByRole('button').evaluate(el=>el.getAttribute('aria-describedby').split(/\s+/).map(id=>document.getElementById(id)?.textContent));
  assert.equal(descriptions.length,2);
  assert.match(descriptions[0],/^최근 예약 실행/);
  assert.match(descriptions[1],/^현재 상태/);
  const recentRun=delayed.locator('time');
  assert.equal(Date.parse(await recentRun.getAttribute('datetime')),Date.parse('2026-10-18T23:50:00Z'));
  for(const label of ['구단 시즌 통계','선수단 재시도']){
   const recent=rows.filter({has:page.getByRole('button',{name:`${label} 예약 작업 정보`,exact:true})}).locator('.dashboard-cron-time');
   assert.equal((await recent.textContent()).replace('최근 예약 실행','').trim(),'—');
   assert.equal(await recent.locator('time').count(),0);
  }
  for(const width of [1440,390,320]){
   await page.setViewportSize({width,height:1000});
   const [titleBox,summaryBox,headerBox]=await Promise.all([heading.boundingBox(),summary.boundingBox(),sync.locator('.panel-heading').boundingBox()]);
   assert.ok(titleBox&&summaryBox&&headerBox,`heading and summary are visible at ${width}px`);
   const summaryCenter=summaryBox.y+summaryBox.height/2;
   assert.ok(summaryBox.x>=titleBox.x+titleBox.width-1&&summaryCenter>=titleBox.y&&summaryCenter<=titleBox.y+titleBox.height,`summary stays on the right of the heading at ${width}px`);
   assert.ok(Math.abs(summaryBox.x+summaryBox.width-headerBox.x-headerBox.width)<=1,`summary aligns to the heading's right edge at ${width}px`);
   const [firstTop,secondTop]=await totals.evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().top));
   assert.ok(Math.abs(firstTop-secondTop)<=1,`both counts stay on one line at ${width}px`);
   assert.equal(await delayed.getByText('매분',{exact:true}).count(),0);
   assert.equal(await recentRun.isVisible(),true);
   assert.equal(await summary.evaluate(el=>el.scrollWidth>el.clientWidth+1),false);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  }
  const refresh=page.locator('.dashboard-title-row').getByRole('button',{name:'새로고침',exact:true});
  assert.equal(await page.getByRole('button',{name:'새로고침',exact:true}).count(),1);
  const reads=await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='admin_get_dashboard_summary').length);
  await page.evaluate(()=>{window.qa.delay=400;});
  await refresh.click();
  await page.waitForFunction(before=>window.qa.reads.filter(row=>row.name==='admin_get_dashboard_summary').length===before+1,reads);
  assert.equal(await page.locator('.overview-metric-link:visible').count(),4);
  assert.equal(await rows.count(),7);
  assert.equal(await page.getByRole('status',{name:'대시보드 불러오는 중',exact:true}).count(),0);
  await ready(page);
  assert.equal(await page.locator('.metric-value .visually-hidden').allTextContents().then(v=>v.join(',')),'20,123,42,2');
 },{initial:{dashboardJobs:true,monitoring:'dashboard-jobs'}});
 await run(browser,'Dashboard scheduled jobs keep one column and hide only the inactive push watchdog',async page=>{
  const sync=page.locator('.sync-panel');
  const list=sync.getByRole('list',{name:'예약 작업 목록',exact:true});
  const rows=list.getByRole('listitem');
  const summary=sync.getByRole('group',{name:'예약 작업 요약',exact:true});
  const watchdog=sync.getByRole('button',{name:'푸시 발송 감시 예약 작업 정보',exact:true});
  await summary.getByText('오류 3개',{exact:true}).waitFor();
  assert.equal(await rows.count(),16);
  assert.equal(await watchdog.count(),0);
  await sync.getByRole('button',{name:'선수단 재시도 예약 작업 정보',exact:true}).waitFor();
  await summary.getByText('주의 4개',{exact:true}).waitFor();
  const statuses=await rows.locator('.dashboard-cron-status .seed-badge__label').allTextContents();
  assert.deepEqual(statuses,['오류','오류','오류','주의','주의','주의','주의',...Array(9).fill('정상')]);
  for(const width of [1440,1140,390,320]){
   await page.setViewportSize({width,height:1000});
   const boxes=await rows.evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().toJSON()));
   assert.ok(boxes.every(box=>Math.abs(box.left-boxes[0].left)<=1&&Math.abs(box.right-boxes[0].right)<=1),`one aligned column at ${width}px`);
   assert.ok(boxes.slice(1).every((box,index)=>box.top>=boxes[index].bottom-1),`one job per row in visual order at ${width}px`);
   assert.ok(boxes.every(box=>box.height>=64),`each job has at least 64px of height at ${width}px`);
   const pad=width<=390?'12px':'16px';
   const padding=await rows.evaluateAll(cards=>cards.map(card=>{
    const css=getComputedStyle(card);
    return [css.paddingTop,css.paddingRight,css.paddingBottom,css.paddingLeft];
   }));
   assert.ok(padding.every(row=>row.join(' ')===`12px ${pad} 12px ${pad}`),`rows have consistent padding at ${width}px`);
   assert.equal(await list.evaluate(el=>el.scrollWidth>el.clientWidth+1),false,`job list fits at ${width}px`);
   assert.equal(await sync.evaluate(el=>el.scrollWidth>el.clientWidth+1),false,`job panel fits at ${width}px`);
   const clipped=await rows.evaluateAll(cards=>cards.flatMap(card=>{
    const box=card.getBoundingClientRect();
    const time=card.querySelector('.dashboard-cron-time').getBoundingClientRect();
    const badge=card.querySelector('.seed-badge__root');
    const bounds=badge.getBoundingClientRect();
    const label=badge.querySelector('.seed-badge__label');
    const overlapsTime=bounds.left<time.right-1&&bounds.right>time.left+1&&bounds.top<time.bottom-1&&bounds.bottom>time.top+1;
    return bounds.left<box.left-1||bounds.right>box.right+1||bounds.top<box.top-1||bounds.bottom>box.bottom+1||overlapsTime||label.scrollWidth>label.clientWidth+1
     ?[{status:label.textContent,cardWidth:box.width,badgeWidth:bounds.width,labelWidth:label.clientWidth}]:[];
   }));
   assert.deepEqual(clipped,[],`badges fit without overlapping the latest run at ${width}px`);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  }
  await page.setViewportSize({width:1140,height:1000});
  await menu(page,'데이터 관리').click();
  await dataTab(page,'동기화 관리');
  await page.getByRole('button',{name:'푸시 발송 감시 자동 동기화 정보',exact:true}).waitFor();
  await page.evaluate(()=>{window.qa.dashboardWatchdogActive=true;});
  await menu(page,'대시보드').click();
  await watchdog.waitFor();
  assert.equal(await rows.count(),17);
  await summary.getByText('오류 3개',{exact:true}).waitFor();
  await summary.getByText('주의 4개',{exact:true}).waitFor();
  const activeWatchdog=rows.filter({has:page.getByRole('button',{name:'푸시 발송 감시 예약 작업 정보',exact:true})});
  assert.equal(await activeWatchdog.locator('.dashboard-cron-status .seed-badge__label').textContent(),'정상');
  assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{initial:{dashboardJobs:true,dashboardJobsGrid:true,monitoring:'dashboard-jobs'}});
 await run(browser,'Dashboard scheduled jobs show only nonzero counts',async page=>{
  const sync=page.locator('.sync-panel');
  const summary=sync.getByRole('group',{name:'예약 작업 요약',exact:true});
  const trigger=page.getByRole('button',{name:'구단 시즌 통계 예약 작업 정보',exact:true});
  const row=sync.getByRole('listitem').filter({has:trigger});
  await row.getByText('주의',{exact:true}).waitFor();
  assert.match(await row.getAttribute('title'),/공식 기록과 앱은 일치하고 공급자 기록이 달라요/);
  assert.deepEqual(await summary.locator('span').allTextContents(),['주의 1개']);
  await trigger.click();
  await page.getByRole('dialog',{name:'구단 시즌 통계',exact:true}).getByText('공급자 불일치',{exact:true}).waitFor();
  await closeDialog(page);
  await page.evaluate(()=>{window.qa.providerProjectionMissing=true;});
  await page.locator('.dashboard-title-row').getByRole('button',{name:'새로고침',exact:true}).click();
  await row.getByText('오류',{exact:true}).waitFor();
  assert.match(await row.getAttribute('title'),/선수 기록이 화면의 집계와 일치하지 않아요/);
  assert.deepEqual(await summary.locator('span').allTextContents(),['오류 1개']);
 },{initial:{providerStats:2}});
 await run(browser,'Dashboard scheduled jobs omit the summary when all jobs are healthy',async page=>{
  const sync=page.locator('.sync-panel');
  const rows=sync.getByRole('list',{name:'예약 작업 목록',exact:true}).getByRole('listitem');
  await rows.first().waitFor();
  assert.equal(await rows.count(),13);
  assert.deepEqual(await rows.locator('.dashboard-cron-status .seed-badge__label').allTextContents(),Array(13).fill('정상'));
  assert.equal(await sync.getByRole('group',{name:'예약 작업 요약',exact:true}).count(),0);
 },{initial:{syncPagination:true}});
 await run(browser,'Dashboard scheduled jobs distinguish failed reads, empty results and recovered rows',async page=>{
  const sync=page.locator('.sync-panel');
  const error=sync.getByText('동기화 상태를 확인할 수 없어요',{exact:true});
  const empty=sync.getByText('등록된 예약 작업이 없어요',{exact:true});
  await error.waitFor();
  assert.equal(await empty.count(),0);
  assert.equal(await sync.getByRole('list',{name:'예약 작업 목록',exact:true}).count(),0);
  await page.evaluate(()=>{window.qa.fail=[];window.qa.dashboardJobsEmpty=true;});
  await sync.getByRole('button',{name:'다시 불러오기',exact:true}).click();
  await empty.waitFor();
  assert.equal(await error.count(),0);
  await page.evaluate(()=>{window.qa.dashboardJobsEmpty=false;});
  await page.locator('.dashboard-title-row').getByRole('button',{name:'새로고침',exact:true}).click();
  await sync.getByRole('button',{name:'경기 후 데이터 갱신 예약 작업 정보',exact:true}).waitFor();
  assert.equal(await empty.count(),0);
  assert.equal(await sync.getByRole('list',{name:'예약 작업 목록',exact:true}).getByRole('listitem').count(),7);
  assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{initial:{dashboardJobs:true,fail:['syncHealth']}});
 await run(browser,'Dashboard cards and persistent header, history and account keyboard',async page=>{
  await ready(page);await page.evaluate(()=>window.header=document.querySelector('.dashboard-header'));
  for(const [label,section,operation] of [['전체 사용자','사용자',null],['커뮤니티','운영 관리','커뮤니티'],['직관 인증','운영 관리','직관 인증'],['1:1 문의','운영 관리','1:1 문의']]){
   await page.getByRole('link',{name:`${label} 목록 보기`,exact:true}).click();await ready(page);assert.equal(await page.getByRole('heading',{level:1,name:section,exact:true}).count(),1);if(operation)assert.equal(await page.getByRole('tab',{name:operation,selected:true,exact:true}).count(),1);assert.equal(await page.evaluate(()=>window.header===document.querySelector('.dashboard-header')),true);await menu(page,'대시보드').click();await ready(page);
  }
  await menu(page,'사용자').click();await page.goBack();await page.getByRole('heading',{level:1,name:'대시보드',exact:true}).waitFor();await page.getByRole('button',{name:'계정 메뉴',exact:true}).click();await page.getByRole('region',{name:'계정 정보',exact:true}).waitFor();await page.keyboard.press('Escape');assert.equal(await page.getByRole('button',{name:'계정 메뉴',exact:true}).getAttribute('aria-expanded'),'false');
 });
 for(const theme of ['light','dark'])await run(browser,`Header ${theme} scrolls with the page without covering workspace menus`,async page=>{
  await ready(page);
  for(const width of [1440,801,800,390]){
   await page.setViewportSize({width,height:900});await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
   const original=await page.locator('.dashboard-header').boundingBox();
   await page.evaluate(()=>window.scrollTo({top:300,behavior:'instant'}));
   const actual=await page.locator('.dashboard-header').evaluate(el=>{const box=el.getBoundingClientRect();return {top:box.top,bottom:box.bottom,scroll:window.scrollY};});
   assert.ok(Math.abs(actual.top-(original.y-actual.scroll))<1,JSON.stringify({width,original,actual}));assert.ok(actual.bottom<0,'Header leaves the viewport with the document');
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
   if(width===1440||width===390)await page.screenshot({path:path.join(artifacts,`header-scroll-${theme}-${width}.png`)});
  }
  await menu(page,'대시보드').click();await ready(page);await page.getByRole('heading',{level:1,name:'대시보드',exact:true}).waitFor();
  await page.getByRole('button',{name:'계정 메뉴',exact:true}).click();await page.getByRole('region',{name:'계정 정보',exact:true}).waitFor();await page.keyboard.press('Escape');
 },{page:'operations',theme});
 await run(browser,'Dashboard failure preserves unknown values and shows Toast',async page=>{await ready(page);assert.equal(await page.locator('.metric-value').first().textContent(),'—');await page.getByRole('alert').waitFor();assert.equal(await page.getByRole('group',{name:'스포츠 API 호출 사용률 집계 불가',exact:true}).count(),1)},{initial:{fail:['admin_get_dashboard_summary','get_admin_provider_usage']}});
 await run(browser,'Dashboard shows the common spinner until overview, quota and first resource status finish',async page=>{
  const {promise,resolve}=Promise.withResolvers();
  await page.route(`${base}/api/admin/system-metrics`,async route=>{
   await promise;
   await route.fulfill({json:monitoringFixture('dashboard-jobs',route.request().postDataJSON().range)});
  });
  const spinner=await onlyPageSpinner(page,'대시보드 불러오는 중');
  const icon=spinner.locator('.spinner-icon');
  assert.notEqual(await icon.evaluate(el=>getComputedStyle(el).animationName),'none');
  assert.equal(await icon.getAttribute('stroke-width'),'3.5');
  assert.equal(await icon.locator('circle[stroke-linecap="round"]').count(),1);
  assert.equal(await spinner.getAttribute('aria-busy'),'true');
  const pieces=page.locator('.overview-grid:visible,.dashboard-charts:visible,.sync-panel:visible');
  assert.equal(await pieces.count(),0);
  try{
   await releaseRead(page,'admin_get_dashboard_summary');
   await onlyPageSpinner(page,'대시보드 불러오는 중');
   assert.equal(await pieces.count(),0);
   const observation=page.waitForRequest(`${base}/api/admin/system-metrics`);
   await releaseRead(page,'get_admin_provider_usage');
   await releaseRead(page,'syncHealth');
   await observation;
   await onlyPageSpinner(page,'대시보드 불러오는 중');
   assert.equal(await pieces.count(),0);
   assert.equal(await animationCount(page),0);
  }finally{resolve();}
  await page.locator('.overview-metric-link').first().waitFor();
  await page.getByRole('button',{name:'서버 자원 수집 예약 작업 정보',exact:true}).waitFor();
  assert.equal(await spinner.count(),0);
  assert.equal(await page.locator('.overview-metric-link').count(),4);
  const overview=page.locator('.overview-grid');
  await assertContentReveal(page,overview);
  await assertContentReveal(page,page.locator('.sync-panel'));
  assert.equal(await animationCount(page),1);
  await overview.evaluate(el=>{window.firstDashboardOverview=el;});
  await menu(page,'사용자').click();
  await menu(page,'대시보드').click();
  assert.equal(await overview.isVisible(),true);
  assert.equal(await overview.evaluate(el=>el===window.firstDashboardOverview),true);
  assert.equal(await page.locator('#dashboard-main').evaluate(el=>Number(getComputedStyle(el).opacity)),1);
  assert.equal(await page.locator('main .loading-spinner:visible').count(),0);
  await assertContentReveal(page,overview);
  assert.equal(await animationCount(page),1);
  const summaryReads=await page.evaluate(()=>window.qa.reads.filter(read=>read.name==='admin_get_dashboard_summary').length);
  await page.locator('.dashboard-title-row').getByRole('button',{name:'새로고침',exact:true}).click();
  await page.waitForFunction(previous=>window.qa.reads.filter(read=>read.name==='admin_get_dashboard_summary').length>previous,summaryReads);
  await ready(page);
  await assertContentReveal(page,overview);
  assert.equal(await animationCount(page),1);
 },{captureAnimations:true,context:{reducedMotion:'no-preference'},initial:{dashboardJobs:true,monitoring:'dashboard-jobs',heldReads:['admin_get_dashboard_summary','get_admin_provider_usage','syncHealth','members']}});
 await run(browser,'Dashboard waits for a terminal live quota result when no recorded observation exists',async page=>{
  const {promise,resolve}=Promise.withResolvers();
  await page.route(`${base}/api/admin/provider-usage`,async route=>{
   await promise;
   await route.fulfill({status:503,json:{code:'PROVIDER_USAGE_NOT_CONFIGURED'}});
  });
  const request=page.waitForRequest(`${base}/api/admin/provider-usage`);
  try{
   await releaseRead(page,'get_admin_provider_usage');
   await request;
   const spinner=await onlyPageSpinner(page,'대시보드 불러오는 중');
   assert.equal(await spinner.locator('.spinner-icon').evaluate(el=>getComputedStyle(el).animationName),'none');
   assert.equal(await page.locator('.overview-metric-link:visible').count(),0);
  }finally{resolve();}
  await page.locator('.overview-metric-link').first().waitFor();
  await page.getByRole('group',{name:'스포츠 API 호출 사용률 집계 불가',exact:true}).waitFor();
  assert.equal(await page.locator('main .loading-spinner:visible').count(),0);
  await assertContentReveal(page,page.locator('.overview-grid'),0);
  assert.equal(await animationCount(page),0);
 },{captureAnimations:true,initial:{monitoring:true,providerEmpty:true,heldReads:['get_admin_provider_usage']}});
 for(const theme of ['light','dark'])await run(browser,`Users ${theme} list search layout, pagination, sorting, team filters and unknown counts`,async page=>{
  await ready(page);assert.equal(await page.locator('.member-row').count(),15);await page.getByRole('button',{name:'2페이지',exact:true}).click();assert.equal(await page.locator('.member-row').count(),5);assert.match(await page.locator('.member-row').last().textContent(),/—/);await page.getByRole('button',{name:'게시글 많은 순으로 정렬',exact:true}).click();assert.match(await page.locator('.member-row').first().textContent(),/테스트 팬 00/);await page.getByRole('button',{name:'게시글 적은 순으로 정렬',exact:true}).click();assert.match(await page.locator('.member-row').first().textContent(),/테스트 팬 18/);
  assert.equal(await page.getByRole('combobox',{name:/^계정 상태:/}).count(),0);
  assert.equal(await page.locator('.club-filters,.club-filter-heading').count(),0);
  assert.equal(await page.getByRole('button',{name:'전체 리그',exact:true}).count(),0);
  for(const width of [1440,801,800,390,320]){
   await page.setViewportSize({width,height:1000});
   const heading=await page.getByRole('heading',{name:/^사용자 목록/}).boundingBox();
   const team=await page.getByRole('combobox',{name:'응원 구단: 모든 응원 팀',exact:true}).boundingBox();
   const search=await page.getByRole('searchbox',{name:'닉네임 · 사용자 ID 검색',exact:true}).boundingBox();
   if(width>800){
    assert.ok(team.x>=heading.x+heading.width,'Desktop team filter appears to the right of the list heading');
    assert.ok(Math.abs(team.y+team.height/2-heading.y-heading.height/2)<1,'Desktop team filter aligns with the list heading');
   }else{
    assert.ok(team.y>=search.y+search.height,'Mobile team filter appears below the search field');
   }
   assert.equal(await page.locator('.user-list-toolbar .seed-select-trigger__value').evaluate(element=>element.scrollWidth<=element.clientWidth),true,'Default team label remains readable');
   assert.ok(search.y>=heading.y+heading.height,'Search appears below the user list heading');
   assert.ok(search.width>=180,'Search remains readable');
   if(width<=760){
    const filters=await page.locator('.user-list-filters').boundingBox();
    const field=await page.locator('.user-list-filters .workspace-seed-search').boundingBox();
    assert.ok(Math.abs(field.width-filters.width)<1,'Mobile search fills the list width');
   }
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
   await page.locator('.users-workspace .table-toolbar').screenshot({path:path.join(artifacts,`users-toolbar-${theme}-${width}.png`)});
   await page.screenshot({path:path.join(artifacts,`users-list-${theme}-${width}.png`),fullPage:true});
  }
  await select(page,'응원 구단','수원 삼성');assert.equal(await page.locator('.member-row').count(),2);await page.getByRole('searchbox',{name:'닉네임 · 사용자 ID 검색',exact:true}).fill('팬 05');assert.equal(await page.locator('.member-row').count(),1);await page.getByRole('searchbox').fill('');await select(page,'응원 구단','모든 응원 팀');assert.equal(await page.locator('.member-row').count(),15);await page.getByRole('searchbox').fill('팬 01');assert.equal(await page.locator('.member-row').count(),1);assert.match(await page.locator('.member-row').first().textContent(),/팬 01/);
  await page.getByRole('searchbox').fill('없는 팬');await page.getByText('조건에 맞는 사용자가 없어요',{exact:true}).waitFor();
 },{page:'users',theme});
 for(const theme of ['light','dark'])await run(browser,`Users ${theme} team membership dialog uses the full roster and restores focus`,async page=>{
  await ready(page);await menu(page,'사용자').click();await ready(page);await select(page,'응원 구단','FC 서울');await page.getByRole('searchbox').fill('없는 팬');
  const reads=await page.evaluate(()=>window.qa.reads),opener=page.getByRole('button',{name:'구단별 가입 현황',exact:true});
  assert.equal(await opener.textContent(),'');assert.equal(await opener.getAttribute('aria-haspopup'),'dialog');
  await opener.focus();await page.keyboard.press('Enter');const modal=page.getByRole('dialog',{name:'구단별 가입 현황',exact:true});await modal.waitFor();
  assert.deepEqual(await modal.getByRole('tab').allTextContents(),['K리그 1','K리그 2','미분류']);
  // The hidden K League 1 sizer repeats rows for height; assertions read the visible list only.
  const list=modal.locator('.team-membership-scroll');
  const groups=modal.locator('.team-membership-group');assert.equal(await groups.count(),1);assert.equal(await modal.getByRole('tab',{name:'K리그 1',exact:true}).getAttribute('aria-selected'),'true');
  const counts=await list.locator('.team-membership-row dd').allTextContents();assert.equal(counts.length,5);
  assert.equal(await list.locator('.team-membership-bar > span').count(),5);
  const ratios=await list.locator('.team-membership-bar').evaluateAll(bars=>bars.map(bar=>bar.firstElementChild.getBoundingClientRect().width/bar.getBoundingClientRect().width));
  assert.ok(Math.abs(ratios[0]-1)<.01);assert.ok(Math.abs(ratios.at(-1)-2/3)<.01);
  assert.equal(await list.locator('.team-membership-row').filter({hasText:'FC 서울'}).locator('dd').textContent(),'3명');
  assert.deepEqual(await list.locator('dd').allTextContents(),['3명','3명','3명','2명','2명']);
  assert.equal(await list.locator('.team-membership-row').filter({hasText:'FC 서울'}).locator('img').getAttribute('src'),'/teams/team-0.webp');
  await modal.getByRole('tab',{name:'K리그 1',exact:true}).focus();await page.keyboard.press('ArrowRight');
  assert.equal(await modal.getByRole('tab',{name:'K리그 2',exact:true}).getAttribute('aria-selected'),'true');assert.equal(await groups.count(),1);
  counts.push(...await list.locator('.team-membership-row dd').allTextContents());assert.equal(await list.getByText('FC 서울',{exact:true}).count(),0);
  const heights=await Promise.all([list,modal.locator('.team-membership-sizer')].map(item=>item.evaluate(element=>element.getBoundingClientRect().height)));assert.ok(Math.abs(heights[0]-heights[1])<1,'Every league list keeps the K League 1 height');
  await list.getByText('수원 삼성',{exact:true}).waitFor();
  assert.equal(await list.locator('.team-membership-bar').evaluateAll(bars=>bars.every(bar=>Math.abs(bar.firstElementChild.getBoundingClientRect().width-bar.getBoundingClientRect().width)<1)),true,'Bars scale to the selected league');
  await page.keyboard.press('ArrowRight');assert.equal(await modal.getByRole('tab',{name:'미분류',exact:true}).getAttribute('aria-selected'),'true');
  counts.push(...await list.locator('.team-membership-row dd').allTextContents());assert.equal(counts.reduce((sum,count)=>sum+Number(count.replace(/[^0-9]/g,'')),0),23);
  await page.keyboard.press('Home');assert.equal(await modal.getByRole('tab',{name:'K리그 1',exact:true}).getAttribute('aria-selected'),'true');
  for(const width of [1440,390,320]){
   await page.setViewportSize({width,height:900});
   assert.equal(await modal.evaluate(el=>{const box=el.getBoundingClientRect();return box.left>=0&&box.right<=innerWidth&&box.top>=0&&box.bottom<=innerHeight&&el.scrollWidth<=el.clientWidth;}),true);
   assert.equal(await list.locator('.team-membership-bar').evaluateAll(bars=>bars.every(bar=>{const box=bar.getBoundingClientRect(),row=bar.closest('.team-membership-row').getBoundingClientRect();return box.width>0&&box.left>=row.left&&box.right<=row.right&&box.bottom<=row.bottom;})),true);
   const heading=await page.locator('.user-list-toolbar > h2').boundingBox(),button=await page.locator('.team-membership-button').boundingBox();assert.ok(button.x>heading.x+heading.width);assert.ok(Math.abs(button.y+button.height/2-heading.y-heading.height/2)<2);
   await modal.screenshot({path:path.join(artifacts,`team-membership-${theme}-${width}.png`)});
   await modal.getByRole('tab',{name:'K리그 2',exact:true}).click();assert.equal(await groups.count(),1);assert.equal(await list.locator('.team-membership-row').count(),4);
   await modal.screenshot({path:path.join(artifacts,`team-membership-k2-${theme}-${width}.png`)});await modal.getByRole('tab',{name:'K리그 1',exact:true}).click();
  }
  await page.keyboard.press('Escape');await modal.waitFor({state:'hidden'});assert.equal(await opener.evaluate(el=>el===document.activeElement),true);
  assert.deepEqual(await page.evaluate(()=>window.qa.reads),reads);assert.equal(await page.getByRole('searchbox').inputValue(),'없는 팬');assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
  await opener.click();await page.goBack();await page.getByRole('heading',{name:'대시보드',level:1,exact:true}).waitFor();assert.equal(await page.getByRole('dialog').count(),0);
 },{theme,initial:{memberCount:23},context:{reducedMotion:theme==='dark'?'no-preference':'reduce'}});
 await run(browser,'Users team membership keeps missing teams separate and displays measured zero counts',async page=>{
  await ready(page);await page.getByRole('button',{name:'구단별 가입 현황',exact:true}).click();const modal=page.getByRole('dialog',{name:'구단별 가입 현황',exact:true});await modal.waitFor();
  const list=modal.locator('.team-membership-scroll');
  assert.equal(await list.locator('.team-membership-row').filter({hasText:'FC 서울'}).locator('dd').textContent(),'0명');
  assert.equal(await list.locator('.team-membership-row').filter({hasText:'FC 서울'}).locator('.team-membership-bar > span').evaluate(el=>el.getBoundingClientRect().width),0);
  const counts=await list.locator('dd').allTextContents();await modal.getByRole('tab',{name:'K리그 2',exact:true}).click();counts.push(...await list.locator('dd').allTextContents());
  assert.equal(await list.locator('.team-membership-bar > span').evaluateAll(fills=>fills.every(fill=>fill.getBoundingClientRect().width===0)),true,'An empty league has empty bars');
  await modal.getByRole('tab',{name:'미분류',exact:true}).click();
  assert.equal(await list.locator('.team-membership-row').filter({hasText:'응원 팀 미설정'}).locator('dd').textContent(),'1명');
  assert.equal(await list.locator('.team-membership-row').filter({hasText:'미등록 구단'}).locator('dd').textContent(),'1명');
  counts.push(...await list.locator('dd').allTextContents());assert.equal(counts.reduce((sum,count)=>sum+Number(count.replace(/[^0-9]/g,'')),0),3);
 },{page:'users',initial:{memberCount:3,memberTeamEdge:true}});
 await run(browser,'Users team membership waits for roster reads and never turns failed counts into zero',async page=>{
  await ready(page);const opener=page.getByRole('button',{name:'구단별 가입 현황',exact:true});await opener.click();const modal=page.getByRole('dialog',{name:'구단별 가입 현황',exact:true});
  const rows=modal.locator('.team-membership-scroll .team-membership-row');
  await modal.getByText('QA 정보를 불러오지 못했어요 다시 시도해 주세요',{exact:true}).waitFor();assert.equal(await rows.count(),0);
  await page.evaluate(()=>{window.qa.fail=[];window.qa.delay=600;});
  await modal.getByRole('button',{name:'다시 불러오기',exact:true}).click();
  await modal.getByRole('status',{name:'구단별 가입 현황 불러오는 중',exact:true}).waitFor();assert.equal(await rows.count(),0);
  await ready(page);assert.equal(await rows.count(),5);assert.deepEqual(await modal.getByRole('tab').allTextContents(),['K리그 1','K리그 2']);await closeDialog(page);
 },{page:'users',initial:{fail:['members'],allTeamsClassified:true}});
 for(const theme of ['light','dark'])await run(browser,`Users ${theme} numbered pagination jumps ten pages and keeps search in sync`,async page=>{
  await ready(page);
  const workspace=page.locator('.users-workspace');
  const navigation=workspace.getByRole('navigation',{name:'페이지 탐색',exact:true});
  const previous=navigation.getByRole('button',{name:'이전 10페이지',exact:true});
  const next=navigation.getByRole('button',{name:'다음 10페이지',exact:true});
  assert.equal(await navigation.count(),1);
  assert.equal(await workspace.getByRole('heading',{name:'사용자 목록',exact:true}).textContent(),'사용자 목록');
  assert.equal(await workspace.getByRole('button',{name:'새로고침',exact:true}).count(),0);
  assert.equal(await workspace.locator('.inline-count,.workspace-pager > span').count(),0);
  assert.deepEqual(await navigation.locator('.workspace-page-numbers button').allTextContents(),['1','2','3','4','5','6','7','8','9']);
  assert.equal(await navigation.getByRole('button',{name:'1페이지',exact:true}).getAttribute('aria-current'),'page');
  assert.equal(await previous.isDisabled(),true);
  assert.equal(await previous.textContent(),'');assert.equal(await next.textContent(),'');
  assert.equal(await workspace.locator(':scope > .workspace-stats > .workspace-stat').count(),3);
  for(const width of [1440,390,320]){
   await page.setViewportSize({width,height:1000});
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
   assert.equal(await navigation.getByRole('button').evaluateAll(buttons=>buttons.every(button=>{const bounds=button.getBoundingClientRect();return bounds.width>=24&&bounds.height>=44;})),true);
   const summary=workspace.locator(':scope > .workspace-stats');
   assert.equal(await summary.evaluate(root=>{
    const cards=[...root.children],top=cards[0].getBoundingClientRect().top;
    return cards.every(card=>{
     const bounds=card.getBoundingClientRect(),value=card.querySelector('strong > span[aria-hidden="true"]').getBoundingClientRect(),unit=card.querySelector('small').getBoundingClientRect();
     return Math.abs(bounds.top-top)<1&&unit.left>=value.right&&unit.top<value.bottom&&unit.right<=bounds.right;
    });
   }),true,'Three summary counts keep their units beside the values');
   await navigation.screenshot({path:path.join(artifacts,`users-pages-${theme}-${width}.png`)});
   await summary.screenshot({path:path.join(artifacts,`users-summary-${theme}-${width}.png`)});
   await workspace.locator('.table-toolbar').screenshot({path:path.join(artifacts,`users-toolbar-${theme}-${width}.png`)});
  }
  await next.click();assert.equal(await navigation.getByRole('button',{name:'11페이지',exact:true}).getAttribute('aria-current'),'page');
  await next.click();assert.equal(await navigation.getByRole('button',{name:'21페이지',exact:true}).getAttribute('aria-current'),'page');
  await previous.click();assert.equal(await navigation.getByRole('button',{name:'11페이지',exact:true}).getAttribute('aria-current'),'page');
  await previous.click();assert.equal(await navigation.getByRole('button',{name:'1페이지',exact:true}).getAttribute('aria-current'),'page');
  await navigation.getByRole('button',{name:'9페이지',exact:true}).click();assert.match(await workspace.locator('.member-row').first().textContent(),/테스트 팬 120/);
  await previous.click();assert.equal(await navigation.getByRole('button',{name:'1페이지',exact:true}).getAttribute('aria-current'),'page');
  for(let target=11;target<=101;target+=10){
   await next.click();
   assert.equal(await navigation.getByRole('button',{name:`${target}페이지`,exact:true}).getAttribute('aria-current'),'page');
  }
  await next.focus();await page.keyboard.press('Enter');
  assert.deepEqual(await navigation.locator('.workspace-page-numbers button').allTextContents(),['100','101','102']);
  assert.equal(await navigation.getByRole('button',{name:'102페이지',exact:true}).getAttribute('aria-current'),'page');
  assert.match(await workspace.locator('.member-row').first().textContent(),/테스트 팬 1515/);
  assert.equal(await next.isDisabled(),true);
  await workspace.getByRole('searchbox').fill('팬 00');assert.equal(await navigation.count(),0);assert.equal(await workspace.locator('.member-row').count(),1);
  await workspace.getByRole('searchbox').fill('');assert.equal(await navigation.getByRole('button',{name:'1페이지',exact:true}).getAttribute('aria-current'),'page');
  await workspace.getByRole('searchbox').fill('없는 팬');assert.equal(await navigation.count(),0);
  assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'users',theme,initial:{memberCount:1530}});
 for(const theme of ['light','dark'])await run(browser,`User detail ${theme} status panels, histories and keyboard focus`,async page=>{
  await ready(page);
  const member=page.getByRole('button',{name:'테스트 팬 00',exact:true});
  await member.click();
  const dialog=page.getByRole('dialog',{name:'사용자 상세정보',exact:true});
  await dialog.waitFor();await ready(page);
  await dialog.locator('.member-avatar-frame img').evaluate(image=>image.decode());
  assert.equal(await dialog.locator('.member-profile h3').textContent(),'테스트 팬 00');
  assert.deepEqual(await statValues(dialog),['19건','0건','0건']);
  await dialog.getByText('내가 작성한 게시글',{exact:true}).click();
  await dialog.locator('.member-history-panel:not([hidden])').getByText('사용자 활동 본문',{exact:true}).waitFor();
  for(const width of [1440,768,390,320]){
   await page.setViewportSize({width,height:1000});
   await dialog.evaluate(element=>element.scrollTop=0);
   const profile=await dialog.locator('.member-profile').boundingBox();
   const content=await dialog.locator('.member-status-content').boundingBox();
   if(width>600)assert.ok(content.x>=profile.x+profile.width,'Desktop status panels sit side by side');
   else assert.ok(content.y>=profile.y+profile.height,'Mobile status panels stack below the profile');
   assert.equal(await dialog.evaluate(element=>element.scrollWidth<=element.clientWidth),true,`Dialog fits ${width}px`);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
   await dialog.screenshot({path:path.join(artifacts,`member-status-${theme}-${width}.png`)});
  }
  await dialog.getByRole('button',{name:'작성 댓글',exact:true}).click();
  await dialog.getByText('내가 작성한 댓글',{exact:true}).waitFor();
  await dialog.getByRole('button',{name:'직관 인증',exact:true}).click();
  await dialog.getByText('직관 승률',{exact:true}).waitFor();
  assert.equal(await dialog.locator('.member-attendance-summary strong').textContent(),'100%');
  await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
  assert.equal(await member.evaluate(element=>element===document.activeElement),true);
  assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'users',theme});
 for(const theme of ['light','dark'])await run(browser,`User detail ${theme} long names and unknown values stay readable`,async page=>{
  await ready(page);await page.locator('.member-row').first().getByRole('button').click();
  const dialog=page.getByRole('dialog',{name:'사용자 상세정보',exact:true});
  await dialog.waitFor();await ready(page);
  await dialog.getByText('미선택',{exact:true}).waitFor();
  await dialog.getByText('리그 미분류',{exact:true}).waitFor();
  await dialog.getByText('미확인',{exact:true}).waitFor();
  assert.deepEqual(await statValues(dialog),['—','—','—']);
  await page.setViewportSize({width:320,height:800});
  assert.equal(await dialog.evaluate(element=>element.scrollWidth<=element.clientWidth),true);
  assert.equal(await dialog.locator('.member-profile h3,.member-details dd').evaluateAll(elements=>elements.every(element=>element.scrollWidth<=element.clientWidth)),true);
  await dialog.getByRole('button',{name:'직관 인증',exact:true}).click();
  assert.equal(await dialog.locator('.member-attendance-summary strong').textContent(),'—');
  await dialog.getByText('예정',{exact:true}).waitFor();
  await dialog.screenshot({path:path.join(artifacts,`member-status-edge-${theme}-320.png`)});
  assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'users',theme,initial:{memberProfileEdge:true,memberUnsettled:true}});
 await run(browser,'User read failure and retry do not invent zero totals',async page=>{await ready(page);await page.getByText('QA 정보를 불러오지 못했어요 다시 시도해 주세요',{exact:true}).waitFor();assert.match(await page.locator('.workspace-stat').first().textContent(),/—/);await page.evaluate(()=>window.qa.fail=[]);await page.getByRole('button',{name:'다시 불러오기',exact:true}).click();await ready(page);assert.equal(await page.locator('.member-row').count(),15)},{page:'users',initial:{fail:['members']}});
 await run(browser,'Operations tabs keep summary DOM and queries stable, including history resets',async page=>{
  await ready(page);await page.evaluate(()=>{window.stats=document.querySelector('.workspace-stats');window.changes=0;new MutationObserver(rows=>window.changes+=rows.length).observe(window.stats,{childList:true,subtree:true,characterData:true})});
  for(const name of ['직관 인증','매치데이','공지사항','1:1 문의','신고 접수','앱 업데이트','커뮤니티']){await tab(page,name);assert.equal(await page.evaluate(()=>window.stats===document.querySelector('.workspace-stats')),true);assert.equal(await page.evaluate(()=>window.qa.reads.filter(x=>x.name==='operationCounts').length),1);assert.equal(await page.evaluate(()=>window.changes),0)}
  await page.getByRole('button',{name:'게시 중인 공지 목록 보기',exact:true}).click();await ready(page);await select(page,'처리 상태','숨김');await page.getByRole('searchbox',{name:'제목 검색',exact:true}).fill('테스트');await page.goBack();await page.getByRole('tab',{name:'커뮤니티',selected:true,exact:true}).waitFor();await page.goForward();await page.getByRole('combobox',{name:'처리 상태: 전체 상태',exact:true}).waitFor();assert.equal(await page.getByRole('searchbox',{name:'제목 검색',exact:true}).inputValue(),'');
 },{page:'operations'});
 await run(browser,'Community title-only rows, pagination, detail and search',async page=>{
  await ready(page);assert.deepEqual(await page.locator('.community-table thead th').allTextContents(),['게시글','작성자','게시판','작성일']);assert.equal(await page.locator('.community-table tbody tr').first().locator('th,td').count(),4);
  await ready(page);assert.equal(await page.locator('.activity-row').count(),15);assert.equal(await page.getByText('커뮤니티 본문 0',{exact:true}).count(),0);await page.getByRole('button',{name:'커뮤니티 제목 0',exact:true}).click();await page.getByRole('dialog').getByText('커뮤니티 본문 0',{exact:true}).waitFor();await closeDialog(page);await page.getByRole('button',{name:'2페이지',exact:true}).click();await ready(page);assert.equal(await page.locator('.activity-row').count(),1);await page.getByRole('searchbox').fill('없는 게시글');await ready(page);await page.getByText('검색 결과가 없어요',{exact:true}).waitFor();assert.equal(await page.getByRole('navigation',{name:'페이지 탐색',exact:true}).count(),0);
 },{page:'operations'});
 for(const theme of ['light','dark'])await run(browser,`Community ${theme} numbered pagination removes duplicate totals and jumps ten pages`,async page=>{
  await ready(page);const panel=page.locator('.activity-workspace');
  assert.equal(await panel.getByRole('button',{name:'새로고침',exact:true}).count(),0);
  assert.equal(await panel.locator('.workspace-toolbar .inline-count').textContent(),'210건');
  const pager=panel.getByRole('navigation',{name:'페이지 탐색',exact:true});
  assert.equal(await pager.count(),1);assert.equal(await pager.locator(':scope > span').count(),0);
  assert.deepEqual(await pager.locator('.workspace-page-numbers button').allTextContents(),['1','2','3','4','5','6','7','8','9']);
  assert.equal(await pager.getByRole('button',{name:'이전 10페이지',exact:true}).isDisabled(),true);
  await pager.getByRole('button',{name:'다음 10페이지',exact:true}).click();await ready(page);
  assert.equal(await pager.getByRole('button',{name:'11페이지',exact:true}).getAttribute('aria-current'),'page');
  assert.match(await panel.locator('.activity-row').first().textContent(),/커뮤니티 제목 150/);
  assert.equal(await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='activity').at(-1).args.page),11);
  await pager.getByRole('button',{name:'다음 10페이지',exact:true}).click();await ready(page);
  assert.equal(await pager.getByRole('button',{name:'14페이지',exact:true}).getAttribute('aria-current'),'page');
  assert.equal(await pager.getByRole('button',{name:'다음 10페이지',exact:true}).isDisabled(),true);
  await pager.getByRole('button',{name:'이전 10페이지',exact:true}).click();await ready(page);
  assert.equal(await pager.getByRole('button',{name:'4페이지',exact:true}).getAttribute('aria-current'),'page');
  await panel.getByRole('searchbox').fill('제목 0');await ready(page);assert.equal(await pager.count(),0);assert.equal(await panel.locator('.activity-row').count(),1);
  await panel.getByRole('searchbox').fill('');await ready(page);assert.equal(await pager.getByRole('button',{name:'1페이지',exact:true}).getAttribute('aria-current'),'page');
  for(const width of [1440,390,320]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await panel.locator('.workspace-toolbar').screenshot({path:path.join(artifacts,`community-toolbar-${theme}-${width}.png`)});await panel.locator('.workspace-table-wrap').screenshot({path:path.join(artifacts,`community-rows-${theme}-${width}.png`)});await pager.screenshot({path:path.join(artifacts,`community-pages-${theme}-${width}.png`)});}
  assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'operations',theme,initial:{activityCount:210}});
 for(const theme of ['light','dark'])await run(browser,`Attendance ${theme} compact rows retain user, match, date, result and detail access`,async page=>{
  await ready(page);const table=page.locator('.attendance-table'),rows=table.locator('.activity-row'),first=rows.first();
  assert.deepEqual(await table.locator('thead th').allTextContents(),['사용자','경기','인증일','결과']);
  assert.equal(await first.locator('th,td').count(),4);assert.equal(await first.locator('th img').getAttribute('src'),'/teams/team-0.webp');
  assert.equal(await first.locator('.attendance-user').textContent(),'테스트 팬 00FC 서울');
  assert.equal(await first.locator('.attendance-venue').textContent(),'서울월드컵경기장');
  assert.deepEqual(await table.locator('.attendance-result').allTextContents(),['승리','무승부','패배','예정','미확인']);
  assert.equal(await rows.last().locator('.attendance-user small').textContent(),'미선택');
  for(const width of [1440,801,800,390,320]){
   await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
   assert.equal(await first.locator('time').isVisible(),true);assert.equal(await first.locator('.attendance-result').isVisible(),true);
   assert.equal(await first.getByRole('button',{name:'FC 서울 vs 수원 삼성',exact:true}).isVisible(),true);
   assert.equal(await rows.evaluateAll(elements=>elements.every(row=>row.scrollWidth<=row.clientWidth)),true,'Long names and fixtures fit each row');
   if(width===1440||width===390){await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));await page.screenshot({path:path.join(artifacts,`attendance-overview-${theme}-${width}.png`)});}
  }
  const opener=first.getByRole('button',{name:'FC 서울 vs 수원 삼성',exact:true});await opener.focus();await page.keyboard.press('Enter');
  await page.getByRole('dialog',{name:'직관 인증 상세정보',exact:true}).waitFor();await ready(page);await page.getByRole('dialog').getByText('GPS 인증',{exact:true}).waitFor();await page.getByRole('dialog').getByText('2 : 1',{exact:true}).waitFor();await closeDialog(page);
  assert.equal(await opener.evaluate(el=>el===document.activeElement),true);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'operations',tab:'attendances',theme,initial:{attendanceOverview:true}});
 for(const theme of ['light','dark'])await run(browser,`Notice ${theme} list uses numbered pages, filters and readable mobile metadata`,async page=>{
  await ready(page);const panel=page.locator('.notices-workspace'),rows=panel.locator('.inbox-row'),pager=panel.getByRole('navigation',{name:'페이지 탐색',exact:true});
  assert.equal(await panel.getByRole('button',{name:'새로고침',exact:true}).count(),0);
  assert.equal(await panel.locator('h2 .inline-count').textContent(),'17건');
  assert.deepEqual(await panel.locator('thead th').allTextContents(),['제목','게시판','등록일','상태']);
  assert.equal(await panel.locator('.workspace-pager > span').count(),0);assert.equal(await rows.count(),15);
  await pager.getByRole('button',{name:'2페이지',exact:true}).click();await ready(page);assert.equal(await rows.count(),2);
  assert.equal(await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='inbox').at(-1).args.page),2);
  await select(page,'처리 상태','숨김');await ready(page);assert.equal(await rows.count(),8);assert.equal(await pager.count(),0);
  await panel.getByRole('searchbox',{name:'제목 검색',exact:true}).fill('테스트 공지 16');await ready(page);assert.equal(await rows.count(),1);assert.equal(await panel.locator('h2 .inline-count').textContent(),'1건');
  await panel.getByRole('searchbox').fill('');await select(page,'처리 상태','전체 상태');await ready(page);
  assert.equal(await pager.getByRole('button',{name:'1페이지',exact:true}).getAttribute('aria-current'),'page');
  for(const width of [1440,801,800,390,320]){
   await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
   assert.equal(await rows.first().locator('.notice-list-meta').isVisible(),width<=800);
   assert.equal(await panel.locator('tbody .seed-badge__label').evaluateAll(labels=>labels.every(label=>{const range=document.createRange();range.selectNodeContents(label);return range.getClientRects().length===1;})),true,'Notice status stays on one line');
   assert.equal(await panel.getByRole('button',{name:'공지 작성',exact:true}).isVisible(),true);
   if(width===1440||width===390){await page.evaluate(()=>{window.scrollTo({top:0,behavior:'instant'});return new Promise(resolve=>window.requestAnimationFrame(()=>window.requestAnimationFrame(resolve)));});await page.screenshot({path:path.join(artifacts,`notice-list-${theme}-${width}.png`)});}
  }
  const opener=panel.getByRole('button',{name:'테스트 공지 0',exact:true});await opener.focus();await page.keyboard.press('Enter');await page.getByRole('dialog',{name:'공지사항',exact:true}).waitFor();await closeDialog(page);assert.equal(await opener.evaluate(el=>el===document.activeElement),true);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'operations',tab:'notices',theme});
 await run(browser,'Notice validation Toast, dialog dropdown, create, edit and visibility RPCs',async page=>{
  await ready(page);await page.getByRole('button',{name:'공지 작성',exact:true}).click();const dialog=page.getByRole('dialog',{name:'공지사항 작성',exact:true});await dialog.getByRole('button',{name:'공지 등록',exact:true}).click();await dialog.getByRole('alert').waitFor();assert.equal(await page.evaluate(()=>window.qa.writes.length),0);await dialog.getByRole('button',{name:'알림 닫기',exact:true}).click();await select(page,'대상 구단','FC 서울');assert.equal(await dialog.getByRole('combobox',{name:'노출 범위: 구단 게시판',exact:true}).count(),1);await dialog.getByLabel('제목',{exact:true}).fill('새 테스트 공지');await dialog.getByLabel('내용',{exact:true}).fill('새 테스트 공지 내용입니다');await dialog.getByRole('button',{name:'공지 등록',exact:true}).click();await dialog.waitFor({state:'hidden'});await ready(page);await page.getByRole('button',{name:'새 테스트 공지',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'수정',exact:true}).click();await page.getByRole('dialog').getByLabel('제목',{exact:true}).fill('수정한 테스트 공지');await page.getByRole('button',{name:'수정 저장',exact:true}).click();await ready(page);await page.getByRole('button',{name:'수정한 테스트 공지',exact:true}).click();await page.getByRole('button',{name:'공지 숨기기',exact:true}).click();await ready(page);assert.deepEqual(await page.evaluate(()=>window.qa.writes.map(x=>x.name)),['admin_create_community_notice','admin_update_community_notice','admin_set_content_visibility']);
 },{page:'operations',tab:'notices'});
 await run(browser,'Inquiry answer validation and save',async page=>{
  await ready(page);await page.getByRole('button',{name:'테스트 문의',exact:true}).click();await page.getByRole('dialog').getByText('테스트 팬 00',{exact:true}).waitFor();await select(page.getByRole('dialog'),'처리 상태','답변 완료');await page.getByRole('dialog').getByRole('button',{name:'저장',exact:true}).click();await page.getByRole('dialog').getByRole('alert').waitFor();assert.equal(await page.evaluate(()=>window.qa.writes.length),0);await page.getByRole('dialog').getByLabel('답변',{exact:true}).fill('문의하신 내용을 확인했습니다');await page.getByRole('dialog').getByRole('button',{name:'저장',exact:true}).click();await ready(page);assert.equal(await page.evaluate(()=>window.qa.writes[0].args.p_status),'ANSWERED');
 },{page:'operations',tab:'inquiries'});
 await run(browser,'Report reason validation, state selection and save',async page=>{await ready(page);await page.getByRole('button',{name:'욕설 · 비방',exact:true}).click();await page.getByText('신고받은 팬',{exact:true}).waitFor();await page.getByRole('dialog').getByRole('button',{name:'저장',exact:true}).click();await page.getByRole('dialog').getByRole('alert').waitFor();await page.getByLabel('처리 사유',{exact:true}).fill('신고 내용을 검토했습니다');await select(page.getByRole('dialog'),'처리 상태','처리 완료');await page.getByRole('dialog').getByRole('button',{name:'저장',exact:true}).click();await ready(page);assert.equal(await page.evaluate(()=>window.qa.writes[0].args.p_status),'RESOLVED')},{page:'operations',tab:'reports'});
 await run(browser,'Viewer cannot access notice, inquiry or report mutation controls',async page=>{await ready(page);assert.equal(await page.getByRole('button',{name:'공지 작성',exact:true}).count(),0);await page.getByRole('button',{name:'테스트 공지 0',exact:true}).click();assert.equal(await page.getByRole('dialog').getByRole('button',{name:'수정',exact:true}).count(),0);await closeDialog(page);await tab(page,'1:1 문의');await page.getByRole('button',{name:'테스트 문의',exact:true}).click();assert.equal(await page.getByRole('dialog').getByRole('button',{name:'저장',exact:true}).count(),0);await closeDialog(page);await tab(page,'신고 접수');await page.getByRole('button',{name:'욕설 · 비방',exact:true}).click();await ready(page);assert.equal(await page.getByRole('dialog').getByRole('button',{name:'저장',exact:true}).count(),0);assert.equal(await page.evaluate(()=>window.qa.writes.length),0)},{page:'operations',tab:'notices',role:'viewer'});
 await run(browser,'Inbox read failure retries without replacing it with an empty result',async page=>{await ready(page);await page.getByRole('button',{name:'다시 불러오기',exact:true}).waitFor();assert.equal(await page.getByText('조건에 맞는 접수 내역이 없어요',{exact:true}).count(),0);await page.evaluate(()=>window.qa.fail=[]);await page.getByRole('button',{name:'다시 불러오기',exact:true}).click();await ready(page);assert.equal(await page.locator('.inbox-row').count(),15)},{page:'operations',tab:'notices',initial:{fail:['inbox']}});
 await run(browser,'SEED brand contrast, keyboard tab navigation and reduced motion',async page=>{
  await ready(page);const community=page.getByRole('tab',{name:'커뮤니티',exact:true});await community.focus();await page.keyboard.press('ArrowRight');await page.getByRole('tab',{name:'직관 인증',selected:true,exact:true}).waitFor();await ready(page);await page.keyboard.press('Home');await page.getByRole('tab',{name:'커뮤니티',selected:true,exact:true}).waitFor();await tab(page,'매치데이');
  const action=page.getByRole('button',{name:'초안 저장',exact:true});
  const colors=await action.evaluate(el=>({background:getComputedStyle(el).backgroundColor,color:getComputedStyle(el).color}));
  assert.equal(colors.background,'rgb(27, 100, 218)');assert.equal(colors.color,'rgb(255, 255, 255)');
  await action.hover();
  await page.mouse.down();
  const pressed=await action.evaluate(async el=>{
   await Promise.all(el.getAnimations().map(animation=>animation.finished));
   const scale=getComputedStyle(el).scale;
   return {active:el.matches(':active'),scale:scale==='none'?1:Number.parseFloat(scale)};
  });
  await page.mouse.move(0,0);
  await page.mouse.up();
  assert.deepEqual(pressed,{active:true,scale:1});
  const luminance=rgb=>{const channels=rgb.match(/\d+/g).map(Number).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return channels[0]*.2126+channels[1]*.7152+channels[2]*.0722};assert.ok((luminance(colors.color)+.05)/(luminance(colors.background)+.05)>=4.5);await page.getByRole('button',{name:'다크 테마로 전환',exact:true}).click();assert.equal(await action.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(27, 100, 218)');
 },{page:'operations'});
 await run(browser,'Mobile export dropdown stays visible, clickable and keyboard accessible',async page=>{
  await ready(page);const combo=page.getByRole('combobox',{name:'파일 형식: PNG',exact:true});await combo.evaluate(el=>el.scrollIntoView({block:'end'}));await combo.click();const list=page.getByRole('listbox',{name:'파일 형식',exact:true});await list.waitFor();const visibility=await list.evaluate(el=>[...el.querySelectorAll('[role=option]')].map(option=>{const r=option.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;return y>=0&&y<innerHeight&&option.contains(document.elementFromPoint(x,y))}));assert.deepEqual(visibility,[true,true]);await page.getByRole('option',{name:'JPG',exact:true}).click();await page.getByRole('combobox',{name:'파일 형식: JPG',exact:true}).focus();await page.keyboard.press('ArrowDown');await page.keyboard.press('Home');await page.keyboard.press('Enter');assert.equal(await page.getByRole('combobox',{name:'파일 형식: PNG',exact:true}).count(),1);
 },{page:'operations',tab:'marketing',context:{viewport:{width:390,height:844}}});
 for(const theme of ['light','dark'])await run(browser,`Marketing matchday ${theme} loads actual fixture selections, preserves snapshots and exports story and feed`,async page=>{
  await ready(page);await pickDate(page,'경기 날짜','2026-10-24');await page.getByRole('button',{name:'경기 불러오기',exact:true}).click();await page.locator('.matchday-fixture').last().waitFor();assert.equal(await page.locator('.matchday-fixture').count(),8);await page.locator('.matchday-fixture').filter({hasText:'전남 vs 대구'}).getByText('순천팔마종합운동장',{exact:true}).waitFor();
  await page.getByRole('button',{name:'초안 저장',exact:true}).click();await page.locator('.marketing-draft-card').waitFor();let stored=await page.evaluate(()=>JSON.parse(localStorage.getItem('kickon-marketing-drafts-development')));assert.equal(stored[0].matchday.matches.length,8);assert.equal(stored[0].format,'story');
  for(const [label,format,height] of [['스토리 9:16','png',1920],['피드 4:5','jpg',1350]]){
   if(height===1350)await select(page,'이미지 규격',label);
   await select(page,'파일 형식',format.toUpperCase());const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:`${format.toUpperCase()} 내보내기`,exact:true}).click()]);const file=await download.path();const bytes=fs.readFileSync(file);assert.ok(bytes.length>10000);if(format==='png'){assert.equal(bytes.readUInt32BE(16),1080);assert.equal(bytes.readUInt32BE(20),height);}await download.saveAs(path.join(artifacts,`matchday-${theme}-${height}.${format}`));
  }
  await select(page,'이미지 규격','스토리 9:16');await page.locator('.matchday-fixture input').first().uncheck();assert.equal(await page.locator('.matchday-fixture input:checked').count(),7);await page.getByRole('button',{name:'초안 저장',exact:true}).click();await page.reload();await ready(page);await page.locator('.marketing-draft-open').click();if(await page.getByRole('dialog').count())await page.getByRole('dialog').getByRole('button',{name:'저장하지 않고 열기',exact:true}).click();assert.equal(await page.locator('.matchday-fixture input:checked').count(),7);
  await pickDate(page,'경기 날짜','2026-10-25');assert.equal(await page.locator('.matchday-fixture').count(),0);await page.evaluate(()=>window.qa.fail.push('marketingMatches'));await page.getByRole('button',{name:'경기 불러오기',exact:true}).click();await page.getByRole('alert').filter({hasText:'QA 정보를 불러오지 못했어요'}).waitFor();assert.equal(await page.locator('.matchday-fixture').count(),0);await page.evaluate(()=>window.qa.fail=[]);await page.getByRole('button',{name:'경기 불러오기',exact:true}).click();await page.locator('.matchday-fixture').last().waitFor();
  for(const width of [1440,390,320]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.screenshot({path:path.join(artifacts,`matchday-editor-${theme}-${width}.png`),fullPage:true});}assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'operations',tab:'marketing',theme});
 await run(browser,'Marketing local drafts, duplicate, deletion and search',async page=>{
  await ready(page);await page.locator('.marketing-title-input').fill('테스트 매치데이');await pickDate(page,'경기 날짜','2026-10-24');await page.getByRole('button',{name:'경기 불러오기',exact:true}).click();await page.locator('.matchday-fixture').first().waitFor();await page.getByRole('button',{name:'초안 저장',exact:true}).click();assert.equal(await page.locator('.marketing-draft-card').count(),1);await page.getByRole('button',{name:'복제',exact:true}).click();await page.getByRole('button',{name:'초안 저장',exact:true}).click();assert.equal(await page.locator('.marketing-draft-card').count(),2);await page.getByRole('button',{name:'테스트 매치데이 복사본 초안 삭제',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'초안 삭제',exact:true}).click();assert.equal(await page.locator('.marketing-draft-card').count(),1);await page.getByRole('searchbox',{name:'저장한 초안 검색',exact:true}).fill('없는 초안');await page.getByText('검색한 초안이 없어요',{exact:true}).waitFor();await page.reload();await page.locator('.marketing-draft-card').waitFor();assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'operations',tab:'marketing'});
 await run(browser,'Marketing matchday uses a spinner on first load and retains the list on refresh',async page=>{
  await ready(page);
  await pickDate(page,'경기 날짜','2026-10-24');
  await page.evaluate(()=>window.qa.delay=600);
  const load=page.getByRole('button',{name:'경기 불러오기',exact:true});
  const spinner=page.getByRole('status',{name:'경기 불러오는 중',exact:true});
  const rows=page.locator('.matchday-fixture');
  await load.click();
  await spinner.locator('.spinner-icon').waitFor();
  assert.equal(await rows.count(),0);
  await rows.last().waitFor();
  const names=await rows.allTextContents();
  assert.equal(names.length,8);
  await load.click();
  await page.locator('.matchday-fixtures[aria-busy="true"]').waitFor();
  assert.equal(await spinner.count(),0);
  assert.deepEqual(await rows.allTextContents(),names);
  await ready(page);
  assert.deepEqual(await rows.allTextContents(),names);
 },{page:'operations',tab:'marketing'});
 await run(browser,'Marketing matchday list fades at scroll boundaries and exports feed and story images',async page=>{
  await ready(page);
  await pickDate(page,'경기 날짜','2026-10-24');
  await page.getByRole('button',{name:'경기 불러오기',exact:true}).click();
  const list=page.locator('.matchday-fixtures');
  await list.locator('.matchday-fixture').first().waitFor();
  assert.equal(await list.locator('.matchday-fixture').count(),8);
  assert.ok(await list.evaluate(el=>el.scrollHeight-el.clientHeight>4));
  const mask=()=>list.evaluate(el=>getComputedStyle(el).maskImage);
  await page.locator('.matchday-fixtures[data-more-below]:not([data-more-above])').waitFor();
  const top=await mask();
  await list.evaluate(el=>{el.scrollTop=(el.scrollHeight-el.clientHeight)/2;});
  await page.locator('.matchday-fixtures[data-more-above][data-more-below]').waitFor();
  const middle=await mask();
  await list.evaluate(el=>{el.scrollTop=el.scrollHeight;});
  await page.locator('.matchday-fixtures[data-more-above]:not([data-more-below])').waitFor();
  const bottom=await mask();
  assert.ok([top,middle,bottom].every(value=>value.startsWith('linear-gradient(')));
  assert.equal(new Set([top,middle,bottom]).size,3);
  await list.evaluate(el=>{el.scrollTop=0;});
  await page.locator('.matchday-fixtures[data-more-below]:not([data-more-above])').waitFor();
  for(const [layout,format,filename,height] of [['피드 4:5','PNG','qa-export.png',1350],['피드 4:5','JPG','qa-export.jpg',1350],['스토리 9:16','PNG','qa-story.png',1920]]){
   await select(page,'이미지 규격',layout);
   await select(page,'파일 형식',format);
   const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:`${format} 내보내기`,exact:true}).click()]);
   const file=path.join(artifacts,filename);
   await download.saveAs(file);
   const bytes=fs.readFileSync(file);
   if(format==='PNG'){
    assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
    assert.equal(bytes.readUInt32BE(16),1080);
    assert.equal(bytes.readUInt32BE(20),height);
   }else assert.equal(bytes.subarray(0,3).toString('hex'),'ffd8ff');
  }
 },{page:'operations',tab:'marketing'});
 }
 for(const theme of ['light','dark'])for(const width of [1440,390]){
  await run(browser,`Dropdown audit ${theme} ${width}px across all admin screens`,async page=>{
   await ready(page);let checked=await auditDropdowns(page);await page.getByRole('button',{name:'계정 메뉴',exact:true}).click();checked+=await auditDropdowns(page,page.getByRole('region',{name:'계정 정보',exact:true}));assert.equal(await page.getByRole('button',{name:'계정 메뉴',exact:true}).getAttribute('aria-expanded'),'true');await page.getByRole('button',{name:'계정 메뉴',exact:true}).click();await menu(page,'사용자').click();await ready(page);checked+=await auditDropdowns(page);await page.locator('.user-list-filters').screenshot({path:path.join(artifacts,`dropdown-users-${theme}-${width}.png`)});
   await menu(page,'운영 관리').click();await ready(page);const tabs=width<=800?page.getByRole('combobox',{name:/^관리 항목:/}):page.getByRole('tablist',{name:'관리 항목',exact:true});assert.ok((await tabs.boundingBox()).height>=(width<=800?44:52));await tabs.screenshot({path:path.join(artifacts,`operation-tabs-${theme}-${width}.png`)});await tab(page,'공지사항');checked+=await auditDropdowns(page);await page.getByRole('button',{name:'공지 작성',exact:true}).click();checked+=await auditDropdowns(page);await page.getByRole('dialog').screenshot({path:path.join(artifacts,`notice-dialog-${theme}-${width}.png`)});await closeDialog(page);await tab(page,'1:1 문의');await page.getByRole('button',{name:'테스트 문의',exact:true}).click();checked+=await auditDropdowns(page);await closeDialog(page);await tab(page,'신고 접수');await page.getByRole('button',{name:'욕설 · 비방',exact:true}).click();await ready(page);checked+=await auditDropdowns(page);await closeDialog(page);await tab(page,'매치데이');checked+=await auditDropdowns(page);
   await menu(page,'데이터 관리').click();await dataTab(page,'경기 일정');await ready(page);checked+=await auditDropdowns(page);const schedule=await openFixture(page,0,true);checked+=await auditDropdowns(page);assert.equal(await schedule.locator('form').evaluate(form=>new FormData(form).get('stadium')),'stadium-0');await select(schedule,'경기장','수원월드컵경기장');assert.equal(await schedule.locator('form').evaluate(form=>new FormData(form).get('stadium')),'stadium-1');await closeDialog(page);await dataTab(page,'동기화 관리');await ready(page);await page.getByRole('button',{name:'수동 동기화',exact:true}).click();checked+=await auditDropdowns(page);await select(page.getByRole('dialog'),'작업','구단 선수단');checked+=await auditDropdowns(page);await closeDialog(page);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
   await page.goto(`${base}/preview-qa?qaScreen=login`);await page.getByRole('heading',{name:'KICKON ADMIN',exact:true}).waitFor();checked+=await auditDropdowns(page);await page.screenshot({path:path.join(artifacts,`login-${theme}-${width}.png`),fullPage:true});console.log(`Audited ${checked} dropdown instances in ${theme} at ${width}px`);
  },{theme,context:{viewport:{width,height:1000}}});
 }
 for(const theme of ['light','dark'])for(const [section,subtab] of [['dashboard',null],['users',null],['operations','community'],['operations','marketing']]){
  await run(browser,`Responsive ${theme} ${section}${subtab?`/${subtab}`:''}`,async page=>{
   await ready(page);for(const width of [1440,1024,768,390,320]){
    await page.setViewportSize({width,height:1000});await page.evaluate(()=>document.fonts.ready);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`No page overflow at ${width}px`);
    if(width===1440||width===390)await page.screenshot({path:path.join(artifacts,`${section}-${subtab||'main'}-${theme}-${width}.png`),fullPage:true});
   }
   await page.getByRole('button',{name:'계정 메뉴',exact:true}).click();await page.getByRole('region',{name:'계정 정보',exact:true}).waitFor();await page.keyboard.press('Escape');const toggle=page.getByRole('button',{name:theme==='light'?'다크 테마로 전환':'라이트 테마로 전환',exact:true});await toggle.click();assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),theme==='light'?'dark':'light');
  },{page:section,tab:subtab,theme});
 }
 for(const theme of ['light','dark'])await run(browser,`Push details ${theme} show category information and real recipient outcomes with search and ten-row pages`,async page=>{
  await ready(page);const link=page.getByRole('link',{name:'라인업 등록 알림 상세 보기',exact:true});await link.focus();await page.keyboard.press('Enter');const detail=page.getByRole('region',{name:'라인업 등록 알림 상세',exact:true}),history=detail.locator('.push-recipient-panel');await detail.waitFor();await ready(page);assert.equal(new URL(page.url()).searchParams.get('push'),'lineup');assert.equal(await page.getByRole('dialog').count(),0);await detail.getByText('응원 구단의 선발 라인업과 변경 내용을 안내해요',{exact:true}).waitFor();assert.equal(await history.locator('tbody tr').count(),10);assert.equal(await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='pushRecipients').at(-1).args.kind),'lineup');
  const users=history.locator('.push-recipient-user');assert.equal(await users.first().locator('img').getAttribute('src'),'/teams/seoul.webp');assert.equal(await users.nth(7).locator('img').count(),0);assert.equal(await users.first().textContent(),'SEL테스트 팬 00');assert.equal(await users.first().locator('b').evaluate(el=>Boolean(el.previousElementSibling?.classList.contains('team-mark'))),true);assert.equal(await users.evaluateAll(elements=>elements.some(el=>/[0-9a-f]{8}-[0-9a-f]{4}-/i.test(el.textContent))),false);
  for(const status of ['접수 성공','발송 실패','발송 대상 없음','기록만','발송 제외','결과 불명','재시도 대기'])assert.ok(await history.getByText(status,{exact:true}).count()>0);await history.getByText('알림 원문 없음',{exact:true}).waitFor();assert.equal(await history.getByRole('columnheader',{name:'최근 오류',exact:true}).count(),0);assert.equal(await history.getByText('DEVICE_UNAVAILABLE',{exact:true}).count(),0);
  assert.equal(await history.locator('tbody tr').nth(1).getByText('부분 성공',{exact:true}).count(),1);assert.equal(await history.locator('tbody tr').nth(7).getByText('발송 대상 없음',{exact:true}).count(),1);assert.equal(await history.locator('.push-recipient-content > span').count(),0);assert.equal(await history.getByText(/기기 접수.*회 시도/).count(),0);
  for(const width of [1440,390,320]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);if(width!==320){await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:path.join(artifacts,`push-detail-${theme}-${width}.png`),fullPage:true});}}await page.setViewportSize({width:1440,height:1000});
  await history.getByRole('button',{name:'다음',exact:true}).click();await ready(page);await history.getByText('테스트 팬 10',{exact:true}).waitFor();await history.getByRole('button',{name:'다음',exact:true}).click();await ready(page);assert.equal(await history.locator('tbody tr').count(),3);await history.getByText('3 / 3',{exact:true}).waitFor();assert.equal(await history.getByRole('button',{name:'다음',exact:true}).isDisabled(),true);
  await select(page,'발송 결과','성공');await ready(page);await history.getByText('17건',{exact:true}).waitFor();await history.getByText('1 / 2',{exact:true}).waitFor();assert.equal(await history.locator('tbody tr').count(),10);assert.equal(await history.getByText('접수 성공',{exact:true}).count(),9);assert.equal(await history.getByText('부분 성공',{exact:true}).count(),1);await history.getByRole('button',{name:'다음',exact:true}).click();await ready(page);assert.equal(await history.locator('tbody tr').count(),7);
  await select(page,'발송 결과','실패');await ready(page);await history.getByText('1건',{exact:true}).waitFor();await history.getByText('1 / 1',{exact:true}).waitFor();assert.equal(await history.locator('tbody tr').count(),1);assert.equal(await history.getByText('발송 실패',{exact:true}).count(),1);assert.equal(await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='pushRecipients').at(-1).args.result),'failure');
  const search=history.getByRole('searchbox',{name:'닉네임 · 사용자 ID 검색',exact:true});await search.fill('테스트 팬 02');await ready(page);assert.equal(await history.locator('tbody tr').count(),1);await history.getByText('1건',{exact:true}).waitFor();await search.fill('테스트 팬 05');await ready(page);await history.getByText('조건에 맞는 발송 내역이 없어요',{exact:true}).waitFor();await select(page,'발송 결과','전체');await ready(page);assert.equal(await history.locator('tbody tr').count(),1);await history.getByText('결과 불명',{exact:true}).waitFor();await search.fill('테스트 팬 22');await ready(page);assert.equal(await history.locator('tbody tr').count(),1);await history.getByText('1 / 1',{exact:true}).waitFor();await search.fill('없는 사용자');await ready(page);await history.getByText('조건에 맞는 발송 내역이 없어요',{exact:true}).waitFor();await search.fill('');await ready(page);assert.equal(await history.locator('tbody tr').count(),10);await detail.getByRole('link',{name:'이전',exact:true}).click();await page.getByRole('heading',{name:'푸시 알림',exact:true}).waitFor();assert.equal(new URL(page.url()).searchParams.has('push'),false);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'push',theme,initial:{monitoring:true,pushMode:'FULL'}});
 await run(browser,'Push toolbar control heights stay aligned across responsive sizes',async page=>{
  await ready(page);const history=page.locator('.push-recipient-panel'),selectControl=history.getByRole('combobox',{name:/^발송 결과:/}),search=history.locator('.workspace-seed-search');
  await selectControl.click();assert.deepEqual(await page.getByRole('listbox',{name:'발송 결과',exact:true}).getByRole('option').allTextContents(),['전체','성공','실패']);await page.getByRole('option',{name:'전체',exact:true}).click();await page.getByRole('listbox',{name:'발송 결과',exact:true}).waitFor({state:'hidden'});
  for(const width of [1440,1280,1279,1024,800,390,320]){await page.setViewportSize({width,height:1000});const dropdownBox=await selectControl.boundingBox(),searchBox=await search.boundingBox();assert.equal(dropdownBox.height,44,`dropdown at ${width}`);assert.equal(searchBox.height,dropdownBox.height,`search at ${width}`);assert.equal(searchBox.y,dropdownBox.y,`alignment at ${width}`);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);if([1440,1024,390].includes(width))await history.locator('.workspace-toolbar').screenshot({path:path.join(artifacts,`push-toolbar-height-${width}.png`)});}
  await select(page,'발송 결과','실패');await ready(page);await history.getByText('1건',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'push',push:'match',initial:{monitoring:true,pushMode:'FULL'}});
 await run(browser,'Push match phase tags combine with result dropdown and search across all pages',async page=>{
  await ready(page);const history=page.locator('.push-recipient-panel'),tags=history.getByRole('navigation',{name:'경기 상태',exact:true});
  assert.deepEqual(await history.locator('thead th').allTextContents(),['사용자','알림','최근 발송 시도','발송 결과']);assert.equal(await tags.getByRole('button').count(),7);assert.equal(await history.locator('.workspace-pager > span').count(),0);await history.locator('.push-phase-filters').getByText('23건',{exact:true}).waitFor();assert.equal(await history.locator(':scope > .system-note').count(),0);const countBox=await history.locator('.push-recipient-count').boundingBox(),tagBox=await tags.boundingBox();assert.ok(countBox.x>=tagBox.x+tagBox.width);
  await history.getByRole('button',{name:'다음',exact:true}).click();await ready(page);await tags.getByRole('button',{name:'경기 시작',exact:true}).click();await ready(page);await history.getByText('6건',{exact:true}).waitFor();await history.getByText('1 / 1',{exact:true}).waitFor();assert.equal(await tags.getByRole('button',{name:'경기 시작',exact:true}).getAttribute('aria-pressed'),'true');assert.equal(await history.locator('tbody tr').count(),6);assert.equal(await history.locator('tbody').getByText('경기 시작',{exact:true}).count(),6);
  await select(page,'발송 결과','성공');await ready(page);await history.getByText('5건',{exact:true}).waitFor();await select(page,'발송 결과','실패');await ready(page);await history.getByText('조건에 맞는 발송 내역이 없어요',{exact:true}).waitFor();await tags.getByRole('button',{name:'후반 시작',exact:true}).click();await ready(page);await history.getByText('1건',{exact:true}).waitFor();await history.getByText('테스트 팬 02',{exact:true}).waitFor();
  const search=history.getByRole('searchbox',{name:'닉네임 · 사용자 ID 검색',exact:true});await search.fill('테스트 팬 03');await ready(page);await history.getByText('조건에 맞는 발송 내역이 없어요',{exact:true}).waitFor();await search.fill('');await select(page,'발송 결과','전체');await tags.getByRole('button',{name:'전반 종료',exact:true}).click();await ready(page);assert.equal(await history.locator('tbody tr').count(),6);await tags.getByRole('button',{name:'경기 종료',exact:true}).click();await ready(page);assert.equal(await history.locator('tbody tr').count(),5);
  for(const width of [1440,390,320]){await page.setViewportSize({width,height:1000});await tags.scrollIntoViewIfNeeded();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);if(width!==320)await history.locator('.workspace-toolbar').locator('..').screenshot({path:path.join(artifacts,`push-phase-tags-${width}.png`)});}
  assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'push',push:'match',initial:{monitoring:true,pushMode:'FULL'}});
 await run(browser,'Push phase changes retain rows while loading and ignore late responses',async page=>{
  await ready(page);const history=page.locator('.push-recipient-panel'),tags=history.getByRole('navigation',{name:'경기 상태',exact:true});
  await page.evaluate(()=>{window.retainedPushTable=document.querySelector('.push-recipient-table');window.qa.delay=600;});
  await tags.getByRole('button',{name:'경기 시작',exact:true}).click();await history.locator('div[aria-busy="true"]').waitFor();assert.equal(await history.locator('.loading-spinner:visible').count(),0);assert.equal(await history.locator('tbody tr').count(),10);assert.equal(await page.evaluate(()=>window.retainedPushTable===document.querySelector('.push-recipient-table')),true);assert.equal(await history.getByRole('button',{name:'다음',exact:true}).isDisabled(),true);await ready(page);assert.equal(await history.locator('tbody tr').count(),6);assert.equal(await history.locator('tbody').getByText('경기 시작',{exact:true}).count(),6);
  await page.evaluate(()=>{window.qa.delay=0;window.qa.readDelays={HALF_TIME:700,SECOND_HALF:30};});await tags.getByRole('button',{name:'전반 종료',exact:true}).click();await history.locator('div[aria-busy="true"]').waitFor();await tags.getByRole('button',{name:'후반 시작',exact:true}).click();await ready(page);assert.equal(await history.locator('tbody').getByText('후반 시작',{exact:true}).count(),6);await page.waitForTimeout(750);assert.equal(await history.locator('tbody').getByText('후반 시작',{exact:true}).count(),6);assert.equal(await history.locator('tbody').getByText('전반 종료',{exact:true}).count(),0);
  await page.evaluate(()=>window.qa.fail=['pushRecipients']);await tags.getByRole('button',{name:'경기 종료',exact:true}).click();await ready(page);await history.getByRole('button',{name:'다시 불러오기',exact:true}).waitFor();assert.equal(await history.locator('tbody tr').count(),0);assert.equal(await history.getByText('0건',{exact:true}).count(),0);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'push',push:'match',initial:{monitoring:true,pushMode:'FULL'}});
 await run(browser,'Push excluded records remain accessible through all results, phase tags and nickname search',async page=>{
  await ready(page);const history=page.locator('.push-recipient-panel'),tags=history.getByRole('navigation',{name:'경기 상태',exact:true});await history.getByRole('button',{name:'다음',exact:true}).click();await ready(page);await select(page,'발송 결과','전체');await history.getByRole('searchbox',{name:'닉네임 · 사용자 ID 검색',exact:true}).fill('테스트 팬 04');await ready(page);await history.getByText('1건',{exact:true}).waitFor();await history.getByText('1 / 1',{exact:true}).waitFor();assert.equal(await history.locator('tbody tr').count(),1);await history.getByText('테스트 팬 04',{exact:true}).waitFor();assert.equal(await history.locator('tbody').getByText('발송 제외',{exact:true}).count(),1);
  await tags.getByRole('button',{name:'전반 종료',exact:true}).click();await ready(page);await history.getByText('조건에 맞는 발송 내역이 없어요',{exact:true}).waitFor();await tags.getByRole('button',{name:'경기 시작',exact:true}).click();await ready(page);assert.equal(await history.locator('tbody tr').count(),1);const search=history.getByRole('searchbox',{name:'닉네임 · 사용자 ID 검색',exact:true});await search.fill('없는 사용자');await ready(page);await history.getByText('조건에 맞는 발송 내역이 없어요',{exact:true}).waitFor();await search.fill('테스트 팬 04');await ready(page);assert.equal(await history.locator('tbody tr').count(),1);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'push',push:'match',initial:{monitoring:true,pushMode:'FULL'}});
 for(const theme of ['light','dark'])await run(browser,`Push row hover ${theme} keeps text and emblems clear without accidental selection`,async page=>{
  await ready(page);const row=page.locator('.push-recipient-table tbody tr').first(),name=row.locator('.push-recipient-user b'),image=row.locator('.team-mark img');const before=await name.evaluate(el=>getComputedStyle(el).color);await row.hover();assert.equal(await name.evaluate(el=>getComputedStyle(el).color),before);assert.equal(await image.evaluate(el=>getComputedStyle(el).opacity),'1');
  const meta=row.locator('.push-recipient-meta');assert.equal(await meta.evaluate(el=>getComputedStyle(el).userSelect),'none');const box=await meta.boundingBox();await page.mouse.move(box.x+5,box.y+8);await page.mouse.down();await page.mouse.move(box.x+140,box.y+8,{steps:12});await row.screenshot({path:path.join(artifacts,`push-row-hover-${theme}.png`)});assert.equal(await page.evaluate(()=>window.getSelection()?.toString()??''),'');await page.mouse.up();if(await page.getByRole('dialog').count())await closeDialog(page);assert.equal(await image.getAttribute('draggable'),'false');
  const button=row.getByRole('button',{name:'테스트 팬 00 발송 상세 보기',exact:true});await button.focus();await page.keyboard.press('Enter');await page.getByRole('dialog',{name:'푸시 발송 상세',exact:true}).waitFor();await ready(page);await closeDialog(page);assert.equal(await button.evaluate(el=>el===document.activeElement),true);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'push',push:'match',theme,initial:{monitoring:true,pushMode:'FULL'}});
 for(const theme of ['light','dark'])await run(browser,`Push delivery modal ${theme} shows success, failure and exclusion without inferring missing reasons`,async page=>{
  await ready(page);const history=page.locator('.push-recipient-panel'),rows=history.locator('tbody tr'),button=history.getByRole('button',{name:'테스트 팬 00 발송 상세 보기',exact:true});await button.focus();await page.keyboard.press('Enter');let modal=page.getByRole('dialog',{name:'푸시 발송 상세',exact:true});await modal.waitFor();await ready(page);await modal.getByText('접수 성공',{exact:true}).waitFor();await modal.getByText('최근 접수 성공',{exact:true}).waitFor();await modal.getByText('접수된 기기',{exact:true}).waitFor();assert.equal(await modal.locator('.push-recipient-user img').getAttribute('src'),'/teams/seoul.webp');assert.equal(await modal.locator('.push-recipient-user').getByText(/00000000-0000/).count(),0);await closeDialog(page);assert.equal(await button.evaluate(el=>el===document.activeElement),true);
  await rows.nth(1).locator('td').last().click();await modal.waitFor();await ready(page);await modal.getByText('부분 성공',{exact:true}).waitFor();await modal.getByText('실패한 기기',{exact:true}).waitFor();await modal.getByText('발송할 수 없는 기기로 확인됐어요',{exact:true}).waitFor();await closeDialog(page);
  await rows.nth(2).click();await modal.waitFor();await ready(page);await modal.getByText('발송 실패',{exact:true}).waitFor();await modal.getByText('실패 사유',{exact:true}).waitFor();await modal.getByText('발송할 수 없는 기기로 확인됐어요',{exact:true}).waitFor();await closeDialog(page);
  await rows.nth(4).click();await modal.waitFor();await ready(page);await modal.getByText('발송 제외',{exact:true}).waitFor();await modal.getByText('해당 종류의 알림 수신 설정이 꺼져 있거나 설정 정보가 없어 발송하지 않았어요',{exact:true}).waitFor();
  for(const width of [1440,390,320]){await page.setViewportSize({width,height:1000});assert.equal(await modal.evaluate(el=>el.scrollWidth>el.clientWidth),false);if(width!==320)await modal.screenshot({path:path.join(artifacts,`push-delivery-${theme}-${width}.png`)});}await page.setViewportSize({width:1440,height:1000});await page.keyboard.press('Escape');await modal.waitFor({state:'hidden'});
  await page.evaluate(()=>window.qa.deliveryReasonMissing=true);await rows.nth(4).click();await modal.waitFor();await ready(page);await modal.getByText('구체적인 제외 사유가 기록되지 않았어요 알림 OFF 여부는 이 기록만으로 확인할 수 없어요',{exact:true}).waitFor();await closeDialog(page);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'push',push:'match',theme,initial:{monitoring:true,pushMode:'FULL'}});
 await run(browser,'Push delivery modal errors retry independently and absent devices do not imply success',async page=>{
  await ready(page);const history=page.locator('.push-recipient-panel'),before=await page.evaluate(()=>window.qa.reads.filter(r=>r.name==='pushRecipients').length);await page.evaluate(()=>window.qa.fail=['pushDeliveryDetail']);await history.locator('tbody tr').nth(7).click();const modal=page.getByRole('dialog',{name:'푸시 발송 상세',exact:true});await modal.waitFor();await modal.getByRole('button',{name:'다시 불러오기',exact:true}).waitFor();assert.equal(await modal.getByText('0개',{exact:true}).count(),0);assert.equal(await modal.getByText('접수 성공',{exact:true}).count(),0);await page.evaluate(()=>window.qa.fail=[]);await modal.getByRole('button',{name:'다시 불러오기',exact:true}).click();await ready(page);await modal.getByText('발송 대상 없음',{exact:true}).waitFor();await modal.getByText('이 알림의 발송 대상 기기가 없어요 기기 미선정의 구체적인 원인은 당시 기록으로 확인해야 해요',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.qa.reads.filter(r=>r.name==='pushRecipients').length),before);await closeDialog(page);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'push',push:'match',initial:{monitoring:true,pushMode:'FULL'}});
 for(const theme of ['light','dark'])await run(browser,`Push dispatch observation ${theme} separates recorded preferences from current settings`,async page=>{
  await ready(page);const history=page.locator('.push-recipient-panel');await history.getByRole('searchbox',{name:'닉네임 · 사용자 ID 검색',exact:true}).fill('테스트 팬 07');await ready(page);
  await page.evaluate(()=>{window.qa.currentPreference=false;window.qa.recipientDiagnosis={version:1,captured_at:'2026-10-19T00:00:00Z',stage:'target_selection',notification_type:'MATCH',phase:'FULL_TIME',preference_exists:true,match_enabled:true,goal_enabled:false,lineup_enabled:true,community_enabled:true,registered_devices:0,selected_devices:0,duplicate_devices:0,outcome:'NO_REGISTERED_DEVICE'};});
  await history.locator('tbody tr').click();const modal=page.getByRole('dialog',{name:'푸시 발송 상세',exact:true});await ready(page);await modal.getByText('발송 대상 없음',{exact:true}).waitFor();
  const valueOf=label=>modal.locator('.workspace-details > div').filter({has:page.getByText(label,{exact:true})}).locator('dd');
  assert.equal(await valueOf('현재 앱 알림 설정').innerText(),'OFF');assert.equal(await valueOf('당시 앱 알림 설정').innerText(),'ON');assert.equal(await valueOf('당시 등록 기기').innerText(),'0개');await modal.getByText('대상 기기를 확인할 때 등록된 푸시 기기가 0개여서 발송을 시도하지 않았어요',{exact:true}).waitFor();
  for(const width of [1440,390,320]){await page.setViewportSize({width,height:1000});assert.equal(await modal.evaluate(el=>el.scrollWidth>el.clientWidth),false);if(width!==320)await modal.screenshot({path:path.join(artifacts,`push-dispatch-observation-${theme}-${width}.png`)});}await closeDialog(page);await page.setViewportSize({width:1440,height:1000});
  await page.evaluate(()=>{window.qa.recipientDiagnosis={...window.qa.recipientDiagnosis,stage:'closed_before_selection',registered_devices:null,selected_devices:null,duplicate_devices:null,outcome:'CLOSED_BEFORE_SELECTION'};});
  await select(page,'발송 결과','전체');await history.getByRole('searchbox',{name:'닉네임 · 사용자 ID 검색',exact:true}).fill('테스트 팬 04');await ready(page);await history.locator('tbody tr').click();await ready(page);assert.equal(await valueOf('당시 등록 기기').innerText(),'선정 전 종료로 미확인');await modal.getByText('해당 종류의 알림 수신 설정이 꺼져 있거나 설정 정보가 없어 발송하지 않았어요',{exact:true}).waitFor();await closeDialog(page);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'push',push:'match',theme,initial:{monitoring:true,pushMode:'FULL'}});

 for(const theme of ['light','dark'])await run(browser,'Push attempt diagnostics '+theme+' shows the recorded UNREGISTERED 404 with no fabricated retry',async page=>{
  await ready(page);await page.getByRole('button',{name:'오늘 발송 오류 목록 보기',exact:true}).click();await ready(page);
  await page.evaluate(()=>window.qa.deliveryDiagnostics={version:1,truncated:false,next_retry_at:null,attempts:[{id:'9007199254740993',target_id:'00000000-0000-4000-8000-000000000010',platform:'android',attempt_number:1,status:'INVALID_TOKEN',classification:'INVALID_TOKEN',error_code:'UNREGISTERED',error_class:null,response_status:404,retry_delay_ms:null,attempted_at:'2026-10-31T03:00:25Z',completed_at:'2026-10-31T03:00:26Z'}]});
  await page.locator('.push-metric-deliveries tbody tr').first().click();await ready(page);
  const modal=page.getByRole('dialog',{name:'푸시 발송 상세',exact:true}),attempt=modal.locator('.push-attempt').first();
  await attempt.waitFor();assert.equal(await attempt.getAttribute('open'),'');
  const valueOf=label=>attempt.locator('.workspace-details > div').filter({has:page.getByText(label,{exact:true})}).locator('dd');
  assert.equal(await valueOf('HTTP 응답').innerText(),'404');assert.equal(await valueOf('오류 코드').innerText(),'UNREGISTERED');assert.equal(await valueOf('오류 종류').innerText(),'기록 없음');assert.equal(await valueOf('재시도 지연').innerText(),'기록 없음');assert.equal(await valueOf('시도 ID').innerText(),'9007199254740993');
  await modal.getByText(/조회 시점 예약 없음/).waitFor();await modal.getByText(/앱이 새 푸시 토큰을 발급받아 등록했는지/).waitFor();
  await modal.locator('.push-trace summary').click();await modal.getByText('발송 ID',{exact:true}).waitFor();
  for(const width of [1440,390,320]){await page.setViewportSize({width,height:1000});assert.equal(await modal.evaluate(el=>el.scrollWidth>el.clientWidth),false);if(width!==320)await modal.screenshot({path:path.join(artifacts,'push-attempt-'+theme+'-'+width+'.png')});}
  await closeDialog(page);await page.evaluate(()=>window.qa.deliveryDiagnostics=undefined);await page.locator('.push-metric-deliveries tbody tr').first().click();await ready(page);
  await modal.getByText('현재 조회에서는 시도별 상세가 제공되지 않아 공급자 HTTP 응답·오류 분류·재시도 예약을 확인할 수 없어요',{exact:true}).waitFor();assert.equal(await modal.locator('.push-attempt').count(),0);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'push',theme,initial:{monitoring:true,pushMode:'FULL',pushMetricDetails:true}});
 for(const theme of ['light','dark'])await run(browser,'Push mixed delivery evidence '+theme+' keeps list and detail partially successful with the failed attempt visible',async page=>{
  await ready(page);await page.getByRole('button',{name:'오늘 발송 오류 목록 보기',exact:true}).click();await ready(page);
  const delivery=page.locator('.push-metric-deliveries tbody tr').first();await delivery.getByText('부분 성공',{exact:true}).waitFor();await delivery.getByText(/2개 중 1개/).waitFor();assert.equal(await delivery.getByText('발송 실패',{exact:true}).count(),0);
  await page.evaluate(()=>{const attempt={platform:'android',attempt_number:1,error_class:null,retry_delay_ms:null,attempted_at:'2026-10-31T04:19:25Z',completed_at:'2026-10-31T04:19:26Z'};window.qa.deliveryDiagnostics={version:1,truncated:false,next_retry_at:null,attempts:[{...attempt,id:'9007199254740993',target_id:'00000000-0000-4000-8000-000000000010',status:'INVALID_TOKEN',classification:'INVALID_TOKEN',error_code:'UNREGISTERED',response_status:404},{...attempt,id:'9007199254740992',target_id:'00000000-0000-4000-8000-000000000011',status:'SUCCEEDED',classification:'SUCCESS',error_code:null,response_status:200}]};});
  await delivery.click();await ready(page);const modal=page.getByRole('dialog',{name:'푸시 발송 상세',exact:true});await modal.getByText('부분 성공',{exact:true}).waitFor();assert.equal(await modal.getByText('발송 실패',{exact:true}).count(),0);
  const valueOf=label=>modal.locator(':scope > .workspace-details > div').filter({has:page.getByText(label,{exact:true})}).locator('dd');
  for(const [label,value] of [['접수된 기기','1개'],['대상 기기','2개'],['실패한 기기','1개'],['발송 시도','2회']])assert.equal(await valueOf(label).innerText(),value);
  const failed=modal.locator('.push-attempt').first();assert.equal(await failed.locator('.workspace-details > div').filter({has:page.getByText('HTTP 응답',{exact:true})}).locator('dd').innerText(),'404');assert.equal(await failed.locator('.workspace-details > div').filter({has:page.getByText('오류 코드',{exact:true})}).locator('dd').innerText(),'UNREGISTERED');
  for(const width of [1440,390,320]){await page.setViewportSize({width,height:1000});assert.equal(await modal.evaluate(el=>el.scrollWidth>el.clientWidth),false);if(width===390)await modal.screenshot({path:path.join(artifacts,'push-mixed-'+theme+'-'+width+'.png')});}assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'push',theme,initial:{monitoring:true,pushMode:'FULL',pushMetricDetails:true,pushMetricMixedOutcome:true}});
 await run(browser,'Push no-target outcomes stay separate from failures and current notification preferences',async page=>{
  await ready(page);const history=page.locator('.push-recipient-panel');await history.getByRole('searchbox',{name:'닉네임 · 사용자 ID 검색',exact:true}).fill('테스트 팬 07');await ready(page);await history.getByText('1건',{exact:true}).waitFor();await history.getByText('테스트 팬 07',{exact:true}).waitFor();await history.locator('tbody tr').click();const modal=page.getByRole('dialog',{name:'푸시 발송 상세',exact:true});await modal.waitFor();await ready(page);await modal.getByText('발송 대상 없음',{exact:true}).waitFor();await modal.getByText('ON',{exact:true}).waitFor();assert.equal(await modal.getByText('실패 사유',{exact:true}).count(),0);await closeDialog(page);
  await page.evaluate(()=>window.qa.currentPreference=false);await history.locator('tbody tr').click();await modal.waitFor();await ready(page);await modal.getByText('OFF',{exact:true}).waitFor();await modal.getByText('발송 대상 없음',{exact:true}).waitFor();await modal.getByText('현재 앱 알림 설정은 조회 시점 기준이에요 · 발송 당시 설정과 휴대폰의 알림 권한은 이 값으로 확인할 수 없어요',{exact:true}).waitFor();for(const width of [1440,390]){await page.setViewportSize({width,height:1000});assert.equal(await modal.evaluate(el=>el.scrollWidth>el.clientWidth),false);await modal.screenshot({path:path.join(artifacts,`push-no-target-off-${width}.png`)});}await page.setViewportSize({width:1440,height:1000});await closeDialog(page);
  await history.getByRole('searchbox',{name:'닉네임 · 사용자 ID 검색',exact:true}).fill('');await select(page,'발송 결과','실패');await ready(page);assert.equal(await history.locator('tbody tr').count(),1);await history.getByText('테스트 팬 02',{exact:true}).waitFor();await history.locator('tbody tr').click();await modal.waitFor();await ready(page);await modal.getByText('발송 실패',{exact:true}).waitFor();await modal.getByText('발송할 수 없는 기기로 확인됐어요',{exact:true}).waitFor();await modal.getByText('OFF',{exact:true}).waitFor();await closeDialog(page);
  await select(page,'발송 결과','전체');await history.getByRole('searchbox',{name:'닉네임 · 사용자 ID 검색',exact:true}).fill('테스트 팬 04');await ready(page);await history.locator('tbody tr').click();await modal.waitFor();await ready(page);await modal.getByText('해당 종류의 알림 수신 설정이 꺼져 있거나 설정 정보가 없어 발송하지 않았어요',{exact:true}).waitFor();await closeDialog(page);
  await page.evaluate(()=>window.qa.currentPreference=null);await history.locator('tbody tr').click();await modal.waitFor();await ready(page);await modal.getByText('확인 불가',{exact:true}).waitFor();await closeDialog(page);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'push',push:'match',initial:{monitoring:true,pushMode:'FULL'}});
 await run(browser,'Push disabled users are omitted before totals, search, result filters and paging',async page=>{
  await ready(page);const history=page.locator('.push-recipient-panel');await history.getByText('21건',{exact:true}).waitFor();assert.equal(await history.locator('tbody tr').count(),10);assert.equal(await history.getByText('테스트 팬 04',{exact:true}).count(),0);assert.equal(await history.getByText('테스트 팬 07',{exact:true}).count(),0);
  await history.getByRole('button',{name:'다음',exact:true}).click();await ready(page);await history.getByRole('button',{name:'다음',exact:true}).click();await ready(page);assert.equal(await history.locator('tbody tr').count(),1);await history.getByText('3 / 3',{exact:true}).waitFor();
  const search=history.getByRole('searchbox',{name:'닉네임 · 사용자 ID 검색',exact:true});await search.fill('테스트 팬 04');await ready(page);await history.getByText('조건에 맞는 발송 내역이 없어요',{exact:true}).waitFor();await search.fill('');await select(page,'발송 결과','전체');await history.getByRole('searchbox',{name:'닉네임 · 사용자 ID 검색',exact:true}).fill('테스트 팬 04');await ready(page);await history.getByText('0건',{exact:true}).waitFor();await history.getByRole('searchbox',{name:'닉네임 · 사용자 ID 검색',exact:true}).fill('테스트 팬 07');await ready(page);await history.getByText('0건',{exact:true}).waitFor();await search.fill('');await select(page,'발송 결과','실패');await ready(page);await history.getByText('테스트 팬 02',{exact:true}).waitFor();await history.getByText('1건',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'push',push:'match',initial:{monitoring:true,pushMode:'FULL',disabledPushRecipients:[4,7]}});
 await run(browser,'Push detail direct URLs preserve errors as unknown and retry only recipients',async page=>{
  await ready(page);const detail=page.getByRole('region',{name:'직관 알림 상세',exact:true}),history=detail.locator('.push-recipient-panel');await history.getByRole('button',{name:'다시 불러오기',exact:true}).waitFor();assert.equal(await history.getByText('0건',{exact:true}).count(),0);assert.equal(await page.getByRole('dialog').count(),0);await page.evaluate(()=>window.qa.fail=[]);await history.getByRole('button',{name:'다시 불러오기',exact:true}).click();await ready(page);assert.equal(await history.locator('tbody tr').count(),10);assert.equal(await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='pushSettings').length),1);assert.equal(await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='catalogue').length),0);await detail.getByRole('link',{name:'이전',exact:true}).click();await page.getByRole('heading',{name:'푸시 알림',exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'push',push:'attendance',initial:{monitoring:true,fail:['pushRecipients']}});
 await run(browser,'Push detail true empty history shows zero without claiming any sends',async page=>{
  await ready(page);const history=page.locator('.push-recipient-panel');await history.getByText('이 알림의 발송 내역이 없어요',{exact:true}).waitFor();await history.getByText('0건',{exact:true}).waitFor();assert.equal(await history.getByText('접수 성공',{exact:true}).count(),0);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'push',push:'system',initial:{monitoring:true,pushRecipientsEmpty:true}});
 await run(browser,'Push menu opens independently, refreshes only settings and restores detail history',async page=>{
  await ready(page);await page.getByRole('heading',{name:'푸시 알림',exact:true}).waitFor();assert.equal(new URL(page.url()).searchParams.get('tab'),'push');assert.equal(await page.evaluate(()=>window.qa.reads.filter(row=>['catalogue','syncJobs','cronJobs','syncHealth','fixtures'].includes(row.name)).length),0);
  const pushReads=()=>page.evaluate(()=>window.qa.reads.filter(row=>row.name==='pushSettings').length);assert.equal(await pushReads(),1);await page.locator('.data-section-heading').getByRole('button',{name:'새로고침',exact:true}).click();await ready(page);assert.equal(await pushReads(),2);
  await dataTab(page,'동기화 관리');await ready(page);assert.equal(await page.locator('.push-settings-panel').isVisible(),false);assert.equal(await pushReads(),2);await dataTab(page,'푸시 알림');await ready(page);assert.equal(await pushReads(),2);
  await page.getByRole('link',{name:'라인업 등록 알림 상세 보기',exact:true}).click();await page.getByRole('region',{name:'라인업 등록 알림 상세',exact:true}).waitFor();await page.goBack();await page.getByRole('heading',{name:'푸시 알림',exact:true}).waitFor();assert.equal(await page.getByRole('dialog').count(),0);await page.goForward();await page.getByRole('region',{name:'라인업 등록 알림 상세',exact:true}).waitFor();assert.equal(await page.getByRole('dialog').count(),0);assert.equal(await pushReads(),2);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'push',initial:{monitoring:true}});
 for(const theme of ['light','dark'])await run(browser,`Push overview ${theme} shows all real outcome counts with current preferences and refreshes independently`,async page=>{
  await ready(page);const stats=page.locator('.push-overview');assert.deepEqual(await stats.locator('.workspace-stat > span').allTextContents(),['푸시 알림 ON','오늘 처리 · 전체 대기','오늘 발송 성공','오늘 발송 오류','오늘 발송 기기 없음','오늘 만료','오늘 결과 미확정','오늘 부분 성공','오늘 발송 제외','발송 대기']);assert.deepEqual(await statValues(stats),['842명','143건','125건','2건','5건','4건','2건','1건','1건','3건']);
  for(const width of [1440,390,320]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);if(width!==320)await page.screenshot({path:path.join(artifacts,`push-overview-${theme}-${width}.png`),fullPage:true});}await page.setViewportSize({width:1440,height:1000});
  await page.evaluate(()=>window.qa.fail=['pushOverview']);await page.locator('.data-section-heading').getByRole('button',{name:'새로고침',exact:true}).click();await ready(page);assert.deepEqual(await statValues(stats),Array(10).fill('—'));assert.equal(await page.locator('.push-settings-panel tbody tr').count(),3);await page.evaluate(()=>window.qa.fail=[]);await page.getByRole('button',{name:'다시 불러오기',exact:true}).click();await ready(page);assert.deepEqual(await statValues(stats),['842명','143건','125건','2건','5건','4건','2건','1건','1건','3건']);
  const before=await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='pushOverview').length);await page.locator('.data-section-heading').getByRole('button',{name:'새로고침',exact:true}).click();await ready(page);assert.equal(await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='pushOverview').length),before+1);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'push',theme,initial:{monitoring:true,pushMode:'FULL'}});
 await run(browser,'Push overview separates unknown preferences and preserves genuine zero counts',async page=>{
  await ready(page);await page.getByText('설정 미확인 2명',{exact:true}).waitFor();assert.deepEqual(await statValues(page.locator('.push-overview')),['842명','143건','125건','2건','5건','4건','2건','1건','1건','3건']);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'push',initial:{monitoring:true,pushUnknown:true}});
 await run(browser,'Push overview empty totals remain zeros while current unknown recipients are omitted from histories',async page=>{
  await ready(page);assert.deepEqual(await statValues(page.locator('.push-overview')),['0명',...Array(9).fill('0건')]);await page.getByRole('link',{name:'경기 알림 상세 보기',exact:true}).click();await ready(page);await page.evaluate(()=>window.qa.unknownPushRecipients=[4,7]);await page.locator('.data-section-heading').getByRole('button',{name:'새로고침',exact:true}).click();await ready(page);const history=page.locator('.push-recipient-panel');await history.getByText('21건',{exact:true}).waitFor();assert.equal(await history.getByText('테스트 팬 04',{exact:true}).count(),0);assert.equal(await history.getByText('테스트 팬 07',{exact:true}).count(),0);await select(page,'발송 결과','전체');await history.getByRole('searchbox',{name:'닉네임 · 사용자 ID 검색',exact:true}).fill('테스트 팬 04');await ready(page);await history.getByText('조건에 맞는 발송 내역이 없어요',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'push',initial:{monitoring:true,pushMode:'FULL',pushOverviewEmpty:true}});
 for(const theme of ['light','dark'])await run(browser,`Push app categories ${theme} match the three app switches, show ON counts and group goal history`,async page=>{
  await ready(page);const panel=page.locator('.push-settings-panel');assert.deepEqual(await panel.locator('tbody th').evaluateAll(nodes=>nodes.map(node=>{const copy=node.cloneNode(true);copy.querySelectorAll('.table-mobile-note').forEach(el=>el.remove());return copy.textContent;})),['라인업 등록 알림','경기 알림','커뮤니티 알림']);assert.deepEqual(await panel.locator('.push-setting-count').allTextContents(),['710명','800명','480명']);assert.equal(await panel.getByRole('link').count(),3);
  for(const width of [1440,390,320]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.equal(await panel.locator('.push-setting-count').first().evaluate(el=>{const range=document.createRange();range.selectNodeContents(el);return range.getBoundingClientRect().right<=el.closest('.workspace-table-wrap').getBoundingClientRect().right;}),true);if(width!==320)await page.screenshot({path:path.join(artifacts,`push-app-categories-${theme}-${width}.png`),fullPage:true});}await page.setViewportSize({width:1440,height:1000});
  await page.evaluate(()=>window.qa.fail=['pushOverview']);await page.locator('.data-section-heading').getByRole('button',{name:'새로고침',exact:true}).click();await ready(page);assert.deepEqual(await panel.locator('.push-setting-count').allTextContents(),['—','—','—']);await page.evaluate(()=>window.qa.fail=[]);await page.getByRole('button',{name:'다시 불러오기',exact:true}).click();await ready(page);assert.deepEqual(await panel.locator('.push-setting-count').allTextContents(),['710명','800명','480명']);
  await panel.getByRole('link',{name:'경기 알림 상세 보기',exact:true}).click();await ready(page);const history=page.locator('.push-recipient-panel'),tags=history.getByRole('navigation',{name:'경기 상태',exact:true});assert.deepEqual(await tags.getByRole('button').allTextContents(),['전체','경기 시작','득점','득점 취소','전반 종료','후반 시작','경기 종료']);await tags.getByRole('button',{name:'득점',exact:true}).click();await ready(page);await history.getByText('4건',{exact:true}).waitFor();assert.equal(await history.locator('tbody tr').count(),4);await tags.getByRole('button',{name:'득점 취소',exact:true}).click();await ready(page);await history.getByText('4건',{exact:true}).waitFor();await select(page,'발송 결과','실패');await ready(page);await history.getByText('1건',{exact:true}).waitFor();assert.equal(await history.locator('tbody tr').count(),1);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'push',theme,initial:{monitoring:true,pushMode:'FULL',pushAppCategories:true}});
 await run(browser,'Push app categories keep partial match preferences separate from ON users',async page=>{
  await ready(page);const row=page.locator('.push-settings-panel tbody tr').nth(1);await row.getByText('부분 설정 2명',{exact:true}).waitFor();assert.ok((await row.locator('.push-setting-count').textContent()).startsWith('800명'));assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'push',initial:{monitoring:true,pushMatchPartial:true}});
 for(const theme of ['light','dark'])await run(browser,`Push metric cards ${theme} open matching lists, user preferences and recorded delivery details`,async page=>{
  await ready(page);const stats=page.locator('.push-overview');assert.deepEqual(await statValues(stats),['23명','31건','13건','2건','5건','4건','2건','1건','1건','3건']);const success=stats.getByRole('button',{name:'오늘 발송 성공 목록 보기',exact:true});await success.focus();await page.keyboard.press('Enter');let panel=page.getByRole('region',{name:'오늘 발송 성공',exact:true});await ready(page);assert.equal(await success.getAttribute('aria-pressed'),'true');await panel.getByText('13건',{exact:true}).waitFor();assert.equal(await panel.locator('tbody tr').count(),10);assert.equal(await panel.locator('tbody tr').first().evaluate(el=>getComputedStyle(el).userSelect),'none');await page.evaluate(()=>{document.activeElement?.blur();window.scrollTo(0,0);});await page.screenshot({path:path.join(artifacts,`push-metric-success-${theme}.png`),fullPage:true});await panel.getByRole('button',{name:'다음',exact:true}).click();await ready(page);assert.equal(await panel.locator('tbody tr').count(),3);await panel.getByRole('button',{name:'이전',exact:true}).click();await ready(page);
  const opener=panel.getByRole('button',{name:'발송 팬 00 발송 상세 보기',exact:true});await opener.click();let modal=page.getByRole('dialog',{name:'푸시 발송 상세',exact:true});await ready(page);await modal.getByText('내 글에 좋아요가 눌렸어요',{exact:true}).waitFor();await modal.getByText('이쟈님이 내 글을 좋아합니다.',{exact:true}).waitFor();await closeDialog(page);assert.equal(await opener.evaluate(el=>el===document.activeElement),true);
  for(const [label,status,count,metric] of [['오늘 발송 오류','발송 실패',2,'delivery_failure'],['오늘 발송 기기 없음','발송 기기 없음',5,'no_target'],['오늘 만료','만료',4,'expired'],['오늘 결과 미확정','결과 불명',2,'unknown'],['오늘 부분 성공','부분 성공',1,'partial'],['오늘 발송 제외','발송 제외',1,'excluded']]){
   await stats.getByRole('button',{name:label+' 목록 보기',exact:true}).click();await ready(page);panel=page.getByRole('region',{name:label,exact:true});await panel.getByText(count+'건',{exact:true}).waitFor();assert.equal(await panel.locator('tbody tr').count(),count);assert.equal(await panel.locator('tbody tr').first().getByText(status,{exact:true}).count(),1);
   assert.equal(await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='pushMetricRecipients').at(-1).args.metric),metric);
   const explanation=panel.locator('tbody tr').first().locator('.push-failure-explanation');await explanation.waitFor();
   if(metric==='expired'){await explanation.getByText(/유효 시간이 지나/).waitFor();await explanation.getByText('PUSH_EXPIRED',{exact:true}).waitFor();await explanation.getByText(/유효 시각/).waitFor();}
   if(metric==='no_target')await explanation.getByText(/발송 대상 기기가 없/).waitFor();
   if(metric==='unknown')await explanation.getByText(/접수 여부를 확인할 수 없/).waitFor();
  }
  const failureSearch=panel.getByRole('searchbox',{name:'닉네임 · 사용자 ID 검색',exact:true});await failureSearch.fill('없는 사용자');await ready(page);await panel.getByText('검색 결과가 없어요',{exact:true}).waitFor();await failureSearch.fill('');await ready(page);
  await stats.getByRole('button',{name:'오늘 발송 오류 목록 보기',exact:true}).click();await ready(page);panel=page.getByRole('region',{name:'오늘 발송 오류',exact:true});
  for(const width of [1440,390,320]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);if(width!==320)await page.screenshot({path:path.join(artifacts,'push-separated-errors-'+theme+'-'+width+'.png'),fullPage:true});}
  await page.setViewportSize({width:1440,height:1000});await panel.locator('tbody tr').first().click();await ready(page);await modal.getByText('실패 사유',{exact:true}).waitFor();await modal.getByText('기기 토큰이 더 이상 유효하지 않아요 앱 삭제 여부는 확인할 수 없어요',{exact:true}).waitFor();await closeDialog(page);
  await stats.getByRole('button',{name:'발송 대기 목록 보기',exact:true}).click();await ready(page);panel=page.getByRole('region',{name:'발송 대기',exact:true});await panel.getByText('3건',{exact:true}).waitFor();assert.equal(await panel.getByText('재시도 대기',{exact:true}).count(),3);
  await stats.getByRole('button',{name:'푸시 알림 ON 목록 보기',exact:true}).click();await ready(page);panel=page.getByRole('region',{name:'푸시 알림 ON 사용자',exact:true});await panel.getByText('23명',{exact:true}).waitFor();assert.equal(await panel.locator('tbody tr').count(),10);assert.deepEqual(await panel.getByRole('columnheader').allTextContents(),['사용자','라인업 등록 알림','경기 알림','커뮤니티 알림']);await panel.getByText('부분 설정',{exact:true}).filter({visible:true}).waitFor();await panel.getByText('확인 불가',{exact:true}).filter({visible:true}).waitFor();assert.equal(await panel.getByText(/00000000-0000/).count(),0);
  await panel.getByRole('button',{name:'다음',exact:true}).click();await ready(page);await panel.getByRole('button',{name:'다음',exact:true}).click();await ready(page);assert.equal(await panel.locator('tbody tr').count(),3);const search=panel.getByRole('searchbox',{name:'닉네임 · 사용자 ID 검색',exact:true});await search.fill('알림 팬 03');await ready(page);assert.equal(await panel.locator('tbody tr').count(),1);await panel.getByText('1 / 1',{exact:true}).waitFor();await search.fill('');await ready(page);
  for(const width of [1440,390,320]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.evaluate(()=>{document.activeElement?.blur();window.scrollTo(0,0);});if(width!==320)await page.screenshot({path:path.join(artifacts,`push-metric-users-${theme}-${width}.png`),fullPage:true});}await page.setViewportSize({width:1440,height:1000});await stats.getByRole('button',{name:'푸시 알림 ON 목록 보기',exact:true}).click();assert.equal(await page.locator('.push-metric-panel').count(),0);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'push',theme,initial:{monitoring:true,pushMetricDetails:true}});
 await run(browser,'Push metric lists preserve zero, retry failures and dismiss a modal when leaving cached tabs',async page=>{
  await ready(page);const stats=page.locator('.push-overview');for(const [label,message] of [['오늘 발송 성공','오늘 접수 성공한 알림이 없어요'],['오늘 발송 오류','오늘 발송 오류가 없어요'],['오늘 발송 기기 없음','오늘 발송 기기가 없었던 알림이 없어요'],['오늘 만료','오늘 만료된 알림이 없어요'],['오늘 결과 미확정','오늘 결과가 미확정인 알림이 없어요'],['오늘 부분 성공','오늘 일부 기기에만 접수된 알림이 없어요'],['오늘 발송 제외','오늘 발송에서 제외된 알림이 없어요'],['발송 대기','발송 대기 중인 알림이 없어요'],['푸시 알림 ON','알림을 켠 사용자가 없어요']]){await stats.getByRole('button',{name:`${label} 목록 보기`,exact:true}).click();await ready(page);await page.locator('.push-metric-panel').getByText(message,{exact:true}).waitFor();}assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'push',initial:{monitoring:true,pushMetricDetails:true,pushMetricEmpty:true}});
 await run(browser,'Push metric list errors retry without inventing counts and route changes close delivery dialogs',async page=>{
  await ready(page);await page.evaluate(()=>window.qa.fail=['pushMetricRecipients']);await page.getByRole('button',{name:'오늘 발송 성공 목록 보기',exact:true}).click();let panel=page.locator('.push-metric-panel');await ready(page);await panel.getByRole('button',{name:'다시 불러오기',exact:true}).waitFor();assert.equal(await panel.getByText('0건',{exact:true}).count(),0);await page.evaluate(()=>window.qa.fail=[]);await panel.getByRole('button',{name:'다시 불러오기',exact:true}).click();await ready(page);await panel.locator('tbody tr').first().click();await page.getByRole('dialog').waitFor();await page.evaluate(()=>{window.history.pushState(null,'','?page=data&tab=monitoring');window.dispatchEvent(new window.PopStateEvent('popstate'));});await page.getByRole('dialog').waitFor({state:'hidden'});assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'push',initial:{monitoring:true,pushMetricDetails:true}});
 await run(browser,'Post-match retry verifies a single request, keeps the modal accessible and does not claim queued work is resolved',async page=>{
  let release;const gate=new Promise(resolve=>{release=resolve;});const requests=[];
  await page.route('**/api/admin/sync-retry',async route=>{requests.push(route.request().postDataJSON());await gate;await route.fulfill({status:202,json:{status:'queued',results:[{league:'kleague',status:'queued',runId:'10000000-0000-4000-8000-000000000001'},{league:'kleague2',status:'queued',runId:'10000000-0000-4000-8000-000000000002'}],message:'재시도를 요청했어요 실제 처리가 완료되면 상태가 자동으로 바뀝니다'}});});
  await ready(page);await page.getByRole('button',{name:'경기 후 데이터 갱신 자동 동기화 정보',exact:true}).click();
  const modal=page.getByRole('dialog',{name:'경기 후 데이터 갱신',exact:true});await modal.getByRole('button',{name:'재시도',exact:true}).click();
  await modal.getByRole('button',{name:'재시도 요청 중',exact:true}).waitFor();assert.equal(await modal.getByRole('button',{name:'닫기',exact:true}).isDisabled(),true);
  await page.keyboard.press('Escape');assert.equal(await modal.isVisible(),true);release();
  await modal.getByRole('alert').filter({hasText:'재시도를 요청했어요'}).waitFor();assert.equal(requests.length,1);assert.equal(requests[0].environment,'production');assert.equal(requests[0].jobName,'kickon-post-match-football-sync');assert.match(requests[0].requestId,/^[0-9a-f-]{36}$/);
  assert.equal(await modal.getByText('오류',{exact:true}).count(),1);assert.equal(await modal.getByText('정상',{exact:true}).count(),0);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'sync',initial:{monitoring:true,automationAudit:true,persistentSyncErrors:true,environment:'production'}});
 for(const [name,options] of [['viewer',{role:'viewer',environment:'production'}],['development',{role:'admin',environment:'development'}]])await run(browser,`Post-match retry ${name} cannot request production recovery`,async page=>{
  await ready(page);await page.getByRole('button',{name:'경기 후 데이터 갱신 자동 동기화 정보',exact:true}).click();const modal=page.getByRole('dialog');assert.equal(await modal.getByRole('button',{name:'재시도',exact:true}).count(),0);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'sync',role:options.role,initial:{monitoring:true,automationAudit:true,persistentSyncErrors:true,environment:options.environment}});
 await run(browser,'Post-match dashboard retry requires matched execution history and fresh same-scope health',async page=>{
  const requests=[];
  const runId='10000000-0000-4000-8000-000000000001';
  const queuedRun={id:`run:${runId}`,job_key:'kickon-post-match-football-sync',source:'run',status:'queued',
   started_at:new Date().toISOString(),finished_at:null,last_succeeded_at:null,message:null,season:2026,
   league_id:'kleague',target_id:'kleague',trigger_type:'retry',counts:null,quarantines:[]};
  await page.route('**/api/admin/sync-retry',async route=>{
   requests.push(route.request().postDataJSON());
   await page.evaluate(run=>{window.qa.postMatchHistory=[run];},queuedRun);
   await route.fulfill({status:202,json:{status:'queued',results:[{league:'kleague',status:'queued',runId}],message:'재시도를 요청했어요 실제 처리가 완료되면 상태가 자동으로 바뀝니다'}});
  });
  const modal=await openDashboardPostMatch(page);
  const scope=modal.getByRole('region',{name:'원인 및 영향 범위',exact:true});
  await scope.getByText('공급자의 경기 종료 확인이 필요해요',{exact:true}).waitFor();
  assert.equal(await scope.getByText('K리그 1 · 2026시즌 · 2건',{exact:true}).count(),1);
  await modal.getByRole('button',{name:'재시도',exact:true}).click();
  await modal.getByRole('alert').filter({hasText:'재시도를 요청했어요'}).waitFor();
  const history=modal.getByRole('region',{name:'실행 기록',exact:true});
  for(const label of ['최근 예약 실행','최근 실제 처리 시도','최근 실제 처리 성공']){
   await history.getByText(label,{exact:true}).waitFor();
  }
  const action=modal.getByRole('region',{name:'조치 결과',exact:true});
  const pending=action.getByRole('status').getByText('처리 확인 중',{exact:true});
  const unknown=action.getByRole('status').getByText('결과 확인 필요',{exact:true});
  const verified=action.getByRole('status').getByText('복구 확인',{exact:true});
  await pending.waitFor();
  const finishedAt=new Date().toISOString();
  const matchingRun={...queuedRun,status:'succeeded',finished_at:finishedAt,counts:{inserted:null,updated:2,skipped:null,failed:null}};
  const sameScope={league_id:'kleague',season:2026,kind:'post_match',state:'BLOCKED',reason_code:'PROVIDER_FINISHED_REQUIRED',affected_count:2};
  const otherScope={...sameScope,league_id:'kleague2'};
  const check=async(history,maintenance,checkedAt=new Date().toISOString())=>{
   const prior=await page.evaluate(({history,maintenance,checkedAt})=>{
    window.qa.postMatchHistory=history;window.qa.postMatchMaintenance=maintenance;window.qa.postMatchCheckedAt=checkedAt;
    return ['syncHealth','syncHistory'].map(name=>window.qa.reads.filter(row=>row.name===name).length);
   },{history,maintenance,checkedAt});
   const verify=action.getByRole('button',{name:'상태 다시 확인',exact:true});
   await verify.click();
   await page.waitForFunction(prior=>['syncHealth','syncHistory'].every((name,index)=>window.qa.reads.filter(row=>row.name===name).length>prior[index]),prior);
   await scope.locator(`time[datetime="${checkedAt}"]`).waitFor();
   await action.locator('button:enabled').filter({hasText:/^상태 다시 확인$/}).waitFor();
  };
  await check([{...matchingRun,id:'run:10000000-0000-4000-8000-000000000009'}],[otherScope]);
  await unknown.waitFor();
  assert.equal(await pending.count(),0);
  assert.equal(await verified.count(),0);
  await check([matchingRun],[sameScope,otherScope]);
  assert.equal(await pending.isVisible(),true);
  assert.equal(await verified.count(),0);
  await check([matchingRun],[otherScope],new Date(Date.parse(finishedAt)-1000).toISOString());
  assert.equal(await pending.isVisible(),true);
  assert.equal(await verified.count(),0);
  await check([matchingRun],[otherScope]);
  await verified.waitFor();
  assert.equal(requests.length,1);
  assert.equal(requests[0].environment,'production');
  assert.equal(requests[0].jobName,'kickon-post-match-football-sync');
 },{role:'operator',initial:{monitoring:true,postMatchIncident:'retry',environment:'production'},context:{viewport:{width:390,height:1000}}});
 await run(browser,'Post-match dashboard retry failure can be checked without sending another request',async page=>{
  const requests=[];
  await page.route('**/api/admin/sync-retry',async route=>{
   requests.push(route.request().postDataJSON());
   await route.fulfill({status:503,json:{error:'QA 요청 결과를 확인할 수 없어요'}});
  });
  const modal=await openDashboardPostMatch(page);
  await modal.getByRole('button',{name:'재시도',exact:true}).click();
  const unknown=modal.getByText('결과 확인 필요',{exact:true});
  await unknown.waitFor();
  const reads=await page.evaluate(()=>{
   window.qa.postMatchMaintenance=[];
   return ['syncHealth','syncHistory'].map(name=>window.qa.reads.filter(row=>row.name===name).length);
  });
  await modal.getByRole('button',{name:'상태 다시 확인',exact:true}).click();
  await page.waitForFunction(reads=>['syncHealth','syncHistory'].every((name,index)=>window.qa.reads.filter(row=>row.name===name).length>reads[index]),reads);
  await ready(page);
  assert.equal(await unknown.isVisible(),true);
  assert.equal(await modal.getByText('복구 확인',{exact:true}).count(),0);
  assert.equal(requests.length,1);
 },{initial:{monitoring:true,postMatchIncident:'retry',environment:'production'}});
 await run(browser,'Post-match dashboard goal repair compares three official matches before and after one confirmation',async page=>{
  const requests=[];
  let release;
  const verification=new Promise(resolve=>{release=resolve;});
  await page.route('**/api/admin/sync-goal-repair',async route=>{
   const index=requests.push(route.request().postDataJSON())-1;
   if(index===2)await verification;
   const status=['ready','repaired','already_repaired'][index];
   await route.fulfill({status:200,json:{status,fixtureCount:3,goalCount:6}});
  });
  const modal=await openDashboardPostMatch(page);
  const comparison=modal.getByRole('region',{name:'득점 기록 확인',exact:true});
  assert.equal(await comparison.count(),0);
  await modal.getByRole('button',{name:'득점 기록 보완 범위 확인',exact:true}).click();
  const confirm=modal.getByRole('button',{name:'3경기 득점 기록 보완',exact:true});
  await confirm.waitFor();
  for(const match of ['대구 FC 1 : 1 화성 FC','서울 이랜드 1 : 1 부산 아이파크','서울 이랜드 0 : 2 대구 FC']){
   await comparison.getByText(match,{exact:true}).waitFor();
  }
  assert.equal(await comparison.getByText('앱 득점 기록 0 / 2건',{exact:true}).count(),3);
  const recovered=modal.getByText('복구 확인',{exact:true});
  try{
   await Promise.all([
    page.waitForRequest(request=>new URL(request.url()).pathname==='/api/admin/sync-goal-repair'&&request.postDataJSON().confirmed===false),
    confirm.click(),
   ]);
   await modal.getByText('처리 확인 중',{exact:true}).first().waitFor();
   assert.equal(await recovered.count(),0);
   assert.equal(await comparison.getByText('앱 득점 기록 0 / 2건',{exact:true}).count(),0);
   assert.equal(await comparison.getByText('앱 득점 기록 2 / 2건',{exact:true}).count(),0);
   await page.evaluate(()=>{window.qa.postMatchMaintenance=[];});
  }finally{release();}
  await recovered.waitFor();
  assert.equal(await comparison.getByText('앱 득점 기록 2 / 2건',{exact:true}).count(),3);
  assert.deepEqual(requests.map(request=>request.confirmed),[false,true,false]);
  assert.ok(requests.every(request=>request.requestId===requests[0].requestId&&request.environment==='production'));
 },{role:'super_admin',initial:{monitoring:true,postMatchIncident:'goals',environment:'production'}});
 await run(browser,'Post-match dashboard checks an uncertain goal repair without confirming twice',async page=>{
  const requests=[];
  await page.route('**/api/admin/sync-goal-repair',async route=>{
   const index=requests.push(route.request().postDataJSON())-1;
   if(index===1){
    await route.fulfill({status:503,json:{error:'QA 저장 여부를 확인할 수 없어요'}});
    return;
   }
   await route.fulfill({status:200,json:{status:index===0?'ready':'already_repaired',fixtureCount:3,goalCount:6}});
  });
  const modal=await openDashboardPostMatch(page);
  await modal.getByRole('button',{name:'득점 기록 보완 범위 확인',exact:true}).click();
  const confirm=modal.getByRole('button',{name:'3경기 득점 기록 보완',exact:true});
  await confirm.click();
  await modal.getByText('결과 확인 필요',{exact:true}).waitFor();
  assert.equal(await confirm.count(),0);
  assert.equal(await modal.getByText('복구 확인',{exact:true}).count(),0);
  assert.equal(await modal.getByText('앱 득점 기록 0 / 2건',{exact:true}).count(),0);
  await modal.getByRole('alert').filter({hasText:'보완 결과를 확인하지 못했어요'}).waitFor();
  await page.evaluate(()=>{window.qa.postMatchMaintenance=[];});
  await modal.getByRole('button',{name:'상태 다시 확인',exact:true}).click();
  await modal.getByText('복구 확인',{exact:true}).waitFor();
  const comparison=modal.getByRole('region',{name:'득점 기록 확인',exact:true});
  assert.equal(await comparison.getByText('앱 득점 기록 2 / 2건',{exact:true}).count(),3);
  assert.deepEqual(requests.map(request=>request.confirmed),[false,true,false]);
  assert.ok(requests.every(request=>request.requestId===requests[0].requestId&&request.environment==='production'));
  await modal.getByRole('region',{name:'조치 결과',exact:true}).scrollIntoViewIfNeeded();
  await modal.screenshot({path:path.join(artifacts,'post-match-goal-recovery-mobile.png')});
 },{role:'admin',initial:{monitoring:true,postMatchIncident:'goals',environment:'production'},context:{viewport:{width:390,height:1000}}});
 for(const role of ['viewer','operator'])await run(browser,`Post-match dashboard ${role} cannot repair goal records`,async page=>{
  const modal=await openDashboardPostMatch(page);
  await modal.getByRole('heading',{name:'원인 및 영향 범위',exact:true}).waitFor();
  assert.equal(await modal.getByRole('button',{name:'득점 기록 보완 범위 확인',exact:true}).count(),0);
  if(role==='viewer')assert.equal(await modal.getByRole('button',{name:'재시도',exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{role,initial:{postMatchIncident:'goals',environment:'production'}});
 await run(browser,'Persistent sync blocks remain visible despite zero cron failures and health errors never display zero',async page=>{
  await ready(page);const card=page.getByRole('button',{name:'오류 작업 목록 보기',exact:true});await card.locator('strong > span[aria-hidden="true"]').filter({hasText:/^1$/}).waitFor();
  assert.equal(await page.getByText('24시간 호출 오류',{exact:true}).count(),0);
  const table=page.locator('.automatic-sync-table');assert.equal(await table.locator('tbody tr').count(),11);
  const row=table.locator('tbody tr').filter({hasText:'경기 후 데이터 갱신'});await row.getByText('오류',{exact:true}).waitFor();
  await card.click();assert.equal(await table.locator('tbody tr').count(),1);await row.click();
  const modal=page.getByRole('dialog',{name:'경기 후 데이터 갱신',exact:true});await modal.getByText(/K리그 1.*공급자 경기 종료 확인.*K리그 2/).waitFor();await closeDialog(page);
  await page.getByRole('button',{name:'전체 작업 보기',exact:true}).click();assert.equal(await table.locator('tbody tr').count(),11);
  await page.evaluate(()=>window.qa.fail.push('syncHealth'));await page.getByRole('button',{name:'새로고침',exact:true}).click();
  await card.getByText('—',{exact:true}).waitFor();assert.equal(await card.isDisabled(),true);assert.equal(await card.getByText('0',{exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'sync',initial:{monitoring:true,automationAudit:true,persistentSyncErrors:true}});
 await run(browser,'Resource collection status uses measured cloud observations after a successful schedule',async page=>{
  const scheduledAt='2026-10-19T00:00:00Z';
  let status='healthy',observedAt='2026-10-18T23:59:00Z',collectionSource='cloud',requests=0;
  await page.route('**/api/admin/system-metrics',route=>{
   requests++;
   const payload=monitoringFixture(true,route.request().postDataJSON().range);
   return route.fulfill({json:{...payload,collectionSource,current:{...payload.current,status,observedAt}}});
  });
  await menu(page,'데이터 관리').click();
  await page.getByRole('heading',{name:'서버 모니터링',exact:true}).waitFor();
  await dataTab(page,'동기화 관리');
  const table=page.locator('.automatic-sync-table'),opener=page.getByRole('button',{name:'서버 자원 수집 자동 동기화 정보',exact:true});
  const row=table.getByRole('row').filter({has:opener});
  const card=page.getByRole('button',{name:'오류 작업 목록 보기',exact:true});
  const count=card.locator('strong > span[aria-hidden="true"]');
  const refresh=page.getByRole('button',{name:'새로고침',exact:true});
  await row.locator('.sync-status-badge[title^="수집 확인 중"]').waitFor();
  await card.getByText('—',{exact:true}).waitFor();
  assert.equal(requests,1);

  status='unreachable';observedAt=scheduledAt;
  await refresh.click();
  await row.getByText('오류',{exact:true}).waitFor();
  await count.filter({hasText:/^1$/}).waitFor();
  await card.click();
  assert.equal(await table.getByRole('row').count(),2);
  await opener.click();
  const detail=page.getByRole('dialog',{name:'서버 자원 수집',exact:true});
  await detail.getByText('최근 서버 자원 수집에서 연결 실패를 기록했어요',{exact:true}).waitFor();
  await closeDialog(page);
  await page.getByRole('button',{name:'전체 작업 보기',exact:true}).click();

  status='healthy';
  await refresh.click();
  await row.getByText('정상',{exact:true}).waitFor();
  await count.filter({hasText:/^0$/}).waitFor();

  status='unreachable';observedAt='2026-10-18T23:59:00Z';
  const response=page.waitForResponse('**/api/admin/system-metrics');
  await refresh.click();
  await response;
  await page.waitForFunction(()=>!document.querySelector('.system-heading button[aria-label="새로고침"]')?.disabled);
  assert.equal(await row.getByText('정상',{exact:true}).count(),1);

  collectionSource='local';status='healthy';observedAt=scheduledAt;
  await refresh.click();
  await row.locator('.sync-status-badge[title^="수집 확인 불가"]').waitFor();
  await card.getByText('—',{exact:true}).waitFor();
  assert.equal(requests,5);
  assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{initial:{monitoring:true,syncOverview:true}});
 for(const theme of ['light','dark'])await run(browser,`Automation audit ${theme} includes every scheduled task and shows read-only push settings`,async page=>{
  await ready(page);await dataTab(page,'푸시 알림');await ready(page);const push=page.locator('.push-settings-panel'),automatic=page.locator('.automatic-sync-table'),section=automatic.locator('..').locator('..');
  assert.equal(await push.locator('tbody tr').count(),3);assert.equal(await push.getByText('실제 발송',{exact:true}).count(),3);assert.equal(await push.getByText('푸시 연결 없음',{exact:true}).count(),0);
  await push.getByRole('link',{name:'라인업 등록 알림 상세 보기',exact:true}).click();const detail=page.getByRole('region',{name:'라인업 등록 알림 상세',exact:true});await detail.waitFor();await detail.getByText('최대 발송 시도',{exact:true}).waitFor();await detail.getByText('5회',{exact:true}).waitFor();assert.equal(await page.getByRole('dialog').count(),0);await detail.getByRole('link',{name:'이전',exact:true}).click();
  await dataTab(page,'동기화 관리');await ready(page);assert.equal(await push.isVisible(),false);assert.equal(await automatic.locator('tbody tr').count(),11);assert.equal(await section.getByRole('button',{name:'다음',exact:true}).count(),0);
  assert.equal(await page.getByRole('searchbox',{name:'작업 검색',exact:true}).count(),0);
  for(const [query,title] of [['attendance','직관 알림'],['prediction','승부 예측 자동 정산'],['push-outbox','푸시 발송 복구']]){
   await automatic.getByRole('button',{name:`${title} 자동 동기화 정보`,exact:true}).click();const modal=page.getByRole('dialog',{name:title,exact:true});await modal.waitFor();assert.deepEqual(await modal.locator('dt').allTextContents(),['예약 활성화','조회 주기']);assert.equal(await modal.getByRole('heading',{name:'기술 정보',exact:true}).count(),0);for(const width of [1440,390]){await page.setViewportSize({width,height:1000});assert.equal(await modal.evaluate(el=>el.scrollWidth>el.clientWidth),false);await modal.screenshot({path:path.join(artifacts,`automation-${query}-${theme}-${width}.png`)});}await page.setViewportSize({width:1440,height:1000});await closeDialog(page);await ready(page);
  }
  await automatic.locator('tbody tr').nth(10).waitFor();assert.equal(await automatic.locator('tbody tr').count(),11);
  for(const width of [1440,390,320]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);if(width!==320){await dataTab(page,'푸시 알림');await push.screenshot({path:path.join(artifacts,`push-settings-${theme}-${width}.png`)});await dataTab(page,'동기화 관리');await ready(page);await page.screenshot({path:path.join(artifacts,`automation-audit-${theme}-${width}.png`),fullPage:true});}}
  assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'sync',theme,initial:{monitoring:true,automationAudit:true,pushMode:'FULL'}});
 for(const [mode,label] of [['SHADOW','기록만'],['OFF','발송 중단'],['ALLOWLIST','허용 계정만']])await run(browser,`Push settings ${mode} preserve the effective mode without treating it as delivered`,async page=>{
  await ready(page);const push=page.locator('.push-settings-panel');assert.equal(await push.getByText(label,{exact:true}).count(),3);assert.equal(await push.getByText('실제 발송',{exact:true}).count(),0);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'push',initial:{monitoring:true,pushMode:mode}});
 await run(browser,'Push settings errors remain unknown and retry independently of the scheduler',async page=>{
  await ready(page);const push=page.locator('.push-settings-panel');await push.getByRole('button',{name:'다시 불러오기',exact:true}).waitFor();assert.equal(await push.getByText('실제 발송',{exact:true}).count(),0);await page.evaluate(()=>window.qa.fail=[]);await push.getByRole('button',{name:'다시 불러오기',exact:true}).click();await ready(page);assert.equal(await push.getByText('기록만',{exact:true}).count(),3);assert.equal(await push.getByText('푸시 연결 없음',{exact:true}).count(),0);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'push',initial:{monitoring:true,fail:['pushSettings']}});
 for(const theme of ['light','dark'])await run(browser,`Unified sync history ${theme} filters tasks, paginates real evidence and shows processing reasons`,async page=>{
  await ready(page);const automatic=page.locator('.automatic-sync-table'),panel=page.locator('.sync-history-panel'),rows=panel.locator('tbody tr');assert.equal(await automatic.locator('tbody tr').count(),13);assert.equal(await page.getByRole('heading',{name:'데이터 갱신 상태',exact:true}).count(),0);assert.equal(await page.getByRole('heading',{name:'최근 실행 내역',exact:true}).count(),0);assert.equal(await rows.count(),10);await panel.getByText('23건',{exact:true}).waitFor();
  assert.equal(await panel.locator('thead th').nth(3).textContent(),'완료 시간');const stateTime=rows.nth(2).locator('td').nth(2);assert.equal(await stateTime.textContent(),'—');assert.match(await rows.nth(5).locator('td').nth(2).textContent(),/2026\. 10\. 19/);assert.equal(await rows.nth(0).locator('td').nth(2).getByText('최근 성공',{exact:true}).count(),0);
  await rows.nth(0).click();let modal=page.getByRole('dialog',{name:'자동 동기화 실행 정보',exact:true});await modal.waitFor();await modal.getByText('예약 실행 완료',{exact:true}).waitFor();await modal.getByText('예약 실행 결과예요 데이터 처리나 푸시 발송의 완료 여부는 해당 처리 기록에서 확인해 주세요',{exact:true}).waitFor();await closeDialog(page);
  await rows.nth(1).click();modal=page.getByRole('dialog',{name:'자동 동기화 실행 정보',exact:true});await modal.waitFor();await modal.getByText('일부 보류',{exact:true}).waitFor();await modal.getByText('보류 선수',{exact:true}).waitFor();await modal.getByText('소속 정보 확인 필요',{exact:true}).waitFor();await closeDialog(page);
  await rows.nth(2).click();modal=page.getByRole('dialog',{name:'자동 동기화 실행 정보',exact:true});await modal.waitFor();await modal.getByText('최근 처리 상태',{exact:true}).waitFor();await modal.getByText('QA 통계 수집 오류',{exact:true}).waitFor();assert.equal(await modal.getByText('최근 성공',{exact:true}).count(),0);assert.equal(await modal.locator('dt').filter({hasText:'완료 시간'}).locator('..').locator('dd').textContent(),'—');await closeDialog(page);
  await panel.getByRole('button',{name:'다음',exact:true}).click();await panel.getByText('2 / 3',{exact:true}).waitFor();await panel.getByRole('button',{name:'다음',exact:true}).click();await panel.getByText('3 / 3',{exact:true}).waitFor();assert.equal(await rows.count(),3);assert.equal(await automatic.locator('tbody tr').count(),13);assert.equal(await automatic.locator('..').locator('..').getByRole('button',{name:'다음',exact:true}).count(),0);
  await select(page,'내역 작업','구단 선수단 · 재시도');await ready(page);await panel.getByText('1 / 1',{exact:true}).waitFor();assert.equal(await rows.count(),8);assert.equal(await panel.getByRole('button',{name:'다음',exact:true}).isDisabled(),true);await select(page,'내역 작업','전체 작업');await ready(page);assert.equal(await rows.count(),10);
  for(const width of [1440,390,320]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);if(width!==320)await panel.screenshot({path:path.join(artifacts,`sync-history-${theme}-${width}.png`)});}assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'sync',theme,initial:{monitoring:true,syncPagination:true}});
 await run(browser,'Unified sync history errors retry without replacing unknown records with an empty success',async page=>{
  await ready(page);const panel=page.locator('.sync-history-panel');await panel.getByRole('button',{name:'다시 불러오기',exact:true}).waitFor();assert.equal(await panel.getByText('0건',{exact:true}).count(),0);await page.evaluate(()=>window.qa.fail=[]);await panel.getByRole('button',{name:'다시 불러오기',exact:true}).click();await ready(page);assert.equal(await panel.locator('tbody tr').count(),10);await panel.locator('tbody tr').first().click();await page.getByRole('dialog').waitFor();await page.getByRole('navigation',{name:'관리 항목',exact:true}).getByRole('button',{name:'푸시 알림',exact:true}).evaluate(el=>el.click());await page.getByRole('dialog').waitFor({state:'hidden'});await ready(page);const reads=await page.evaluate(()=>window.qa.reads.filter(r=>r.name==='syncHistory').length);await dataTab(page,'동기화 관리');await ready(page);assert.equal(await page.getByRole('dialog').count(),0);assert.ok(await page.evaluate(()=>window.qa.reads.filter(r=>r.name==='syncHistory').length)>reads);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'sync',initial:{monitoring:true,syncOverview:true,fail:['syncHistory']}});
 for(const theme of ['light','dark'])await run(browser,`Automatic sync compact modal ${theme} shows only schedule, activation and confirmed health`,async page=>{
  await ready(page);const automatic=page.locator('.automatic-sync-table'),opener=automatic.getByRole('button',{name:'실시간 경기 자동 동기화 정보',exact:true});assert.deepEqual(await automatic.locator('thead th').allTextContents(),['작업','예약 주기','현재 상태','최근 예약 실행']);assert.deepEqual(await automatic.locator('.sync-status-badge').allTextContents(),['정상','정상','—','—']);assert.deepEqual(await automatic.locator('tbody tr').first().locator('.sync-schedule-tags .seed-badge__label').allTextContents(),['매분','약 7초마다']);
  await opener.focus();await page.keyboard.press('Enter');let modal=page.getByRole('dialog',{name:'실시간 경기',exact:true});await modal.waitFor();await ready(page);assert.equal(await page.locator('.sync-detail-page').count(),0);assert.equal(await automatic.isVisible(),true);assert.deepEqual(await modal.locator('dt').allTextContents(),['예약 활성화','예약 주기','라인업 조회','경기 상태 조회','경기 중 조회']);assert.equal(await modal.locator('strong').count(),0);assert.equal(await modal.getByText('켜짐',{exact:true}).count(),1);assert.equal(await modal.locator('details,summary,.sync-technical-details,.sync-detail-records').count(),0);assert.equal(await modal.getByText('kickon-live-football-sync',{exact:true}).count(),0);await modal.getByText('현재 조회 대상 경기가 없어요',{exact:true}).waitFor();assert.deepEqual(await modal.getByRole('group',{name:'리그별 상태',exact:true}).locator('.sync-status-badge').allTextContents(),['정상','정상']);
  assert.equal(await modal.getByText('예약 주기',{exact:true}).locator('..').locator('dd').textContent(),'매분');
  for(const width of [1440,390,320]){await page.setViewportSize({width,height:844});assert.equal(await modal.evaluate(el=>el.scrollWidth>el.clientWidth),false);assert.equal(await modal.evaluate(el=>el.scrollHeight>el.clientHeight),false);if(width!==320)await modal.screenshot({path:path.join(artifacts,`automatic-sync-compact-${theme}-${width}.png`)});}await page.setViewportSize({width:1440,height:1000});await page.keyboard.press('Escape');await modal.waitFor({state:'hidden'});assert.equal(await opener.evaluate(el=>el===document.activeElement),true);
  await automatic.getByRole('button',{name:'구단 선수단 자동 동기화 정보',exact:true}).click();modal=page.getByRole('dialog',{name:'구단 선수단',exact:true});await modal.waitFor();await modal.getByText('정상',{exact:true}).waitFor();assert.equal(await modal.locator('.sync-health-summary p').count(),1);await modal.getByText('매일 04시 10분',{exact:true}).waitFor();await closeDialog(page);
  await automatic.getByRole('button',{name:'선수단 재시도 자동 동기화 정보',exact:true}).click();modal=page.getByRole('dialog',{name:'선수단 재시도',exact:true});await modal.waitFor();await modal.getByText('꺼짐',{exact:true}).waitFor();await modal.getByText('자동 실행이 꺼져 있어요',{exact:true}).waitFor();assert.equal(await modal.locator('.sync-health-summary .seed-badge__root').count(),0);assert.deepEqual(await modal.locator('dt').allTextContents(),['예약 활성화','조회 주기']);await closeDialog(page);
  await page.locator('.sync-history-table tbody tr').first().click();await page.getByRole('dialog',{name:'자동 동기화 실행 정보',exact:true}).waitFor();await closeDialog(page);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'sync',theme,initial:{monitoring:true,syncOverview:true}});
 for(const theme of ['light','dark'])await run(browser,`Automatic sync modal health ${theme} preserves real errors, league states and read retries`,async page=>{
  await ready(page);await page.clock.install();await dataTab(page,'동기화 관리');await ready(page);const automatic=page.locator('.automatic-sync-table'),row=automatic.locator('tbody tr').first();await row.click();const modal=page.getByRole('dialog',{name:'실시간 경기',exact:true}),lamp=modal.locator('.sync-health-summary .sync-status-badge');await modal.waitFor();
  for(const [mode,label,tone] of [['idle','정상','green'],['lineup','정상','green'],['live','정상','green'],['error','오류','red'],['stale','오류','red'],['paused','—','gray'],['off','—','gray']]){
   await page.evaluate(mode=>window.qa.syncHealthMode=mode,mode);await page.clock.fastForward(30000);await lamp.getByText(label,{exact:true}).waitFor();assert.equal(await lamp.getAttribute('data-tone'),tone);assert.equal(await row.locator('.sync-status-badge').getAttribute('data-tone'),tone);assert.deepEqual(await modal.getByRole('group',{name:'리그별 상태',exact:true}).locator('.sync-status-badge').allTextContents(),mode==='off'?['—','—']:mode==='paused'?['—','정상']:['error','stale'].includes(mode)?['오류','정상']:['정상','정상']);
  }
  await page.evaluate(()=>{window.qa.syncHealthMode='live';window.qa.fail.push('syncHealth');});await page.clock.fastForward(30000);await lamp.getByText('—',{exact:true}).waitFor();assert.equal(await modal.getByText('정상',{exact:true}).count(),0);await page.evaluate(()=>window.qa.fail=[]);await modal.getByRole('button',{name:'다시 불러오기',exact:true}).click();await ready(page);await lamp.getByText('정상',{exact:true}).waitFor();await closeDialog(page);await dataTab(page,'구단 관리');await ready(page);const reads=await page.evaluate(()=>window.qa.reads.filter(r=>r.name==='syncHealth').length);await page.clock.fastForward(30000);assert.equal(await page.evaluate(()=>window.qa.reads.filter(r=>r.name==='syncHealth').length),reads);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',theme,initial:{monitoring:true,syncOverview:true}});
 for(const environment of ['development','production'])await run(browser,`Provider stats warning and projection error in ${environment}`,async page=>{
  await ready(page);
  const metrics=page.locator('.automatic-sync-table tr').filter({has:page.getByRole('button',{name:'구단 시즌 통계 자동 동기화 정보',exact:true})});
  const badge=metrics.locator('.sync-status-badge');
  await badge.getByText('공급자 불일치',{exact:true}).waitFor();
  assert.equal(await badge.getAttribute('data-tone'),'orange');
  assert.match(await badge.getAttribute('title'),/공식 기록과 앱은 일치/);
  const errorCount=page.getByText('오류 작업',{exact:true}).locator('..').locator('strong > span[aria-hidden="true"]');
  await errorCount.filter({hasText:/^0$/}).waitFor();
  await page.screenshot({path:path.join(artifacts,`provider-warning-${environment}.png`)});
  await page.evaluate(()=>{window.qa.providerProjectionMissing=true;});
  await page.locator('.data-section-heading').getByRole('button',{name:'새로고침',exact:true}).click();
  await badge.getByText('오류',{exact:true}).waitFor();
  assert.equal(await badge.getAttribute('data-tone'),'red');
  await errorCount.filter({hasText:/^1$/}).waitFor();
  await page.screenshot({path:path.join(artifacts,`projection-error-${environment}.png`)});
  assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'sync',initial:{environment,monitoring:true,providerStats:environment==='development'?2:71}});
 await run(browser,'Automatic sync modal preserves the full list and browser history without search or paging',async page=>{
  await ready(page);const automatic=page.locator('.automatic-sync-table'),list=automatic.locator('..').locator('..');assert.equal(await page.getByRole('searchbox',{name:'작업 검색',exact:true}).count(),0);const filteredCount=await automatic.locator('tbody tr').count();assert.equal(filteredCount,13);assert.equal(await list.getByRole('button',{name:'다음',exact:true}).count(),0);const opener=automatic.getByRole('button').last();await opener.focus();await page.keyboard.press('Enter');let modal=page.getByRole('dialog');await modal.waitFor();const href=page.url();assert.equal(await automatic.isVisible(),true);await page.goBack();await modal.waitFor({state:'hidden'});assert.equal(await opener.evaluate(el=>el===document.activeElement),true);assert.equal(await page.getByRole('searchbox',{name:'작업 검색',exact:true}).count(),0);assert.equal(await automatic.locator('tbody tr').count(),filteredCount);await page.goForward();await modal.waitFor();await page.reload();await ready(page);modal=page.getByRole('dialog');await modal.waitFor();assert.equal(page.url(),href);await closeDialog(page);assert.equal(new URL(page.url()).searchParams.has('sync'),false);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'sync',initial:{monitoring:true,syncPagination:true}});
 await run(browser,'Automatic sync old direct URLs open a compact modal, retry reads and close on route changes',async page=>{
  await ready(page);const modal=page.getByRole('dialog',{name:'구단 선수단',exact:true});await modal.getByRole('button',{name:'다시 불러오기',exact:true}).waitFor();assert.equal(await modal.getByText('정상',{exact:true}).count(),0);await page.evaluate(()=>window.qa.fail=[]);await modal.getByRole('button',{name:'다시 불러오기',exact:true}).click();await ready(page);await modal.getByText('켜짐',{exact:true}).waitFor();assert.deepEqual(await modal.locator('dt').allTextContents(),['예약 활성화','조회 주기']);await page.evaluate(()=>{window.history.pushState(null,'','?page=data&tab=monitoring');window.dispatchEvent(new window.PopStateEvent('popstate'));});await modal.waitFor({state:'hidden'});assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'sync',sync:'kickon-team-squad-refresh',initial:{monitoring:true,syncOverview:true,fail:['cronJobs','syncHealth']}});
 await run(browser,'Automatic sync unknown old URL stays unknown and closes to the list',async page=>{
  await ready(page);const modal=page.getByRole('dialog');await modal.getByText('자동 동기화 작업을 찾을 수 없어요',{exact:true}).waitFor();await closeDialog(page);assert.equal(new URL(page.url()).searchParams.has('sync'),false);await page.locator('.automatic-sync-table').waitFor();assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'sync',sync:'missing-job',initial:{monitoring:true,syncOverview:true}});
 await run(browser,'Automatic sync failed settings remain unknown and retry without hiding recorded data results',async page=>{
  await ready(page);await page.evaluate(()=>window.qa.fail.push('cronJobs','syncHealth'));await dataTab(page,'동기화 관리');await ready(page);await page.getByText('QA 정보를 불러오지 못했어요 다시 시도해 주세요',{exact:true}).waitFor();assert.deepEqual(await page.locator('.workspace-stats > .workspace-stat > strong').allTextContents(),['—','—','—','—']);assert.equal(await page.locator('.sync-history-table tbody tr').count(),10);await page.evaluate(()=>window.qa.fail=[]);await page.getByRole('button',{name:'다시 불러오기',exact:true}).click();await ready(page);assert.equal(await page.locator('.automatic-sync-table tbody tr').count(),4);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',initial:{monitoring:true,syncOverview:true}});
 await run(browser,'Automatic sync viewers see a read-only compact modal without execution controls',async page=>{
  await ready(page);assert.equal(await page.getByRole('button',{name:'수동 동기화',exact:true}).count(),0);await page.locator('.automatic-sync-table tbody tr').first().click();const modal=page.getByRole('dialog',{name:'실시간 경기',exact:true});await modal.waitFor();assert.equal(await modal.getByRole('button',{name:'수동 동기화',exact:true}).count(),0);assert.equal(await modal.locator('.sync-technical-details').count(),0);await closeDialog(page);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'sync',role:'viewer',initial:{monitoring:true,syncOverview:true}});
 for(const theme of ['light','dark'])await run(browser,`Dashboard scheduled jobs ${theme} opens read-only job details and restores keyboard focus`,async page=>{
  await ready(page);
  const href=page.url();
  const trigger=page.locator('.sync-panel').getByRole('button',{name:'경기 후 데이터 갱신 예약 작업 정보',exact:true});
  await trigger.focus();
  await page.keyboard.press('Enter');
  const modal=page.getByRole('dialog',{name:'경기 후 데이터 갱신',exact:true});
  await modal.getByText('예정된 예약 실행이 3분 넘게 확인되지 않았어요',{exact:true}).waitFor();
  assert.equal(await modal.getByText('조회 주기',{exact:true}).locator('..').locator('dd').textContent(),'매분');
  assert.equal(await modal.getByRole('button',{name:'재시도',exact:true}).count(),0);
  assert.equal(page.url(),href);
  await page.mouse.click(8,8);
  await modal.waitFor({state:'hidden'});
  assert.equal(await trigger.evaluate(el=>document.activeElement===el),true);
  assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{theme,role:'viewer',initial:{dashboardJobs:true,environment:'production'}});
 for(const theme of ['light','dark'])await run(browser,`Fixture all leagues ${theme} start in date order across divisions without a shared round filter`,async page=>{
  await ready(page);await dataTab(page,'경기 일정');await ready(page);await page.getByRole('combobox',{name:'리그: 전체 리그',exact:true}).waitFor();assert.deepEqual(await statValues(page),['20경기','3경기','0경기','0경기']);assert.equal(await page.getByRole('combobox',{name:/^라운드:/}).count(),0);const table=page.locator('.fixture-schedule-table');assert.equal(await table.locator('tbody tr').count(),15);await page.getByRole('button',{name:'다음',exact:true}).click();await ready(page);assert.deepEqual(await table.locator('tbody tr td:first-of-type').allTextContents(),['K리그 1','K리그 1','K리그 1','K리그 1','K리그 2']);
  await select(page,'리그','K리그 2');await ready(page);assert.deepEqual(await statValues(page),['1경기','1경기','0경기','0경기']);await page.getByRole('combobox',{name:'라운드: 전체 라운드',exact:true}).waitFor();await select(page,'라운드','7라운드');await select(page,'구단','수원 삼성');await ready(page);await select(page,'리그','전체 리그');await ready(page);assert.equal(await page.getByRole('combobox',{name:/^라운드:/}).count(),0);assert.equal(await page.getByRole('combobox',{name:'구단: 전체 구단',exact:true}).count(),1);assert.equal(await page.getByRole('button',{name:'이전',exact:true}).isDisabled(),true);const last=await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='fixtures').at(-1).args);assert.equal(last.league,'all');assert.equal(last.round,'all');assert.equal(last.page,1);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',theme,initial:{monitoring:true,fixtureRounds:true}});
 for(const theme of ['light','dark'])await run(browser,`Fixture cards ${theme} select registered scheduled today and live matches and reset paging and narrow filters`,async page=>{
  await ready(page);await dataTab(page,'경기 일정');await ready(page);const table=page.locator('.fixture-schedule-table');assert.deepEqual(await statValues(page),['21경기','1경기','2경기','2경기']);await page.getByRole('button',{name:'다음',exact:true}).click();await ready(page);
  const card=label=>page.getByRole('button',{name:`${label} 목록 보기`,exact:true});
  await card('예정 경기').click();await ready(page);assert.equal(await table.locator('tbody tr').count(),1);assert.equal(await card('예정 경기').getAttribute('aria-pressed'),'true');assert.equal(await page.getByRole('button',{name:'이전',exact:true}).isDisabled(),true);assert.deepEqual(await table.locator('tbody tr td:last-child').allTextContents(),['예정']);
  await card('오늘 경기').focus();await page.keyboard.press('Enter');await ready(page);assert.equal(await table.locator('tbody tr').count(),2);assert.deepEqual(await table.locator('tbody tr td:last-child').allTextContents(),['진행 중','하프타임']);
  await card('진행 중인 경기').click();await ready(page);assert.equal(await table.locator('tbody tr').count(),2);assert.equal(await card('오늘 경기').getAttribute('aria-pressed'),'false');assert.equal(await card('진행 중인 경기').getAttribute('aria-pressed'),'true');
  await select(page,'리그','K리그 1');await ready(page);await select(page,'라운드','30라운드');await select(page,'구단','FC 서울');await ready(page);await card('등록 경기').click();await ready(page);assert.equal(await page.getByRole('combobox',{name:'라운드: 전체 라운드',exact:true}).count(),1);assert.equal(await page.getByRole('combobox',{name:'구단: 전체 구단',exact:true}).count(),1);assert.equal(await table.locator('tbody tr').count(),15);assert.equal(await card('등록 경기').getAttribute('aria-pressed'),'true');
  await page.setViewportSize({width:390,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await card('진행 중인 경기').click();await ready(page);await page.getByText('선택한 조건의 경기가 없어요',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.qa.writes.length),0);await page.screenshot({path:path.join(artifacts,`fixture-cards-${theme}-390.png`),fullPage:true});
 },{page:'data',theme,initial:{monitoring:true,fixtureFilters:true}});
 for(const theme of ['light','dark'])await run(browser,`Fixture rounds ${theme} filter the whole season, reset league scope and retain cached selections`,async page=>{
  await ready(page);await dataTab(page,'경기 일정');await ready(page);await select(page,'리그','K리그 1');await ready(page);assert.equal(await page.getByRole('combobox',{name:'리그: K리그 1',exact:true}).count(),1);await page.getByRole('combobox',{name:'라운드: 전체 라운드',exact:true}).waitFor();await select(page,'라운드','30라운드');await ready(page);assert.equal(await page.getByLabel('시작일',{exact:true}).count(),0);assert.equal(await page.getByLabel('종료일',{exact:true}).count(),0);const table=page.locator('.fixture-schedule-table');assert.equal(await table.locator('tbody tr').count(),15);await page.getByRole('button',{name:'다음',exact:true}).click();await ready(page);assert.equal(await table.locator('tbody tr').count(),2);
  await select(page,'라운드','31라운드');await ready(page);assert.equal(await table.locator('tbody tr').count(),1);await table.getByRole('button',{name:/일정 정보$/}).filter({hasText:'2026. 11. 02 (월) 14:00'}).waitFor();assert.equal(await page.getByRole('button',{name:'이전',exact:true}).isDisabled(),true);const last=await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='fixtures').at(-1).args);assert.deepEqual(last,{league:'kleague',team:'all',from:'2026-01-01',to:'2026-12-31',page:1,filter:'all',round:'31'});
  await select(page,'라운드','라운드 미분류');await ready(page);assert.equal(await table.locator('tbody tr').count(),1);await select(page,'라운드','전체 라운드');await ready(page);assert.equal(await table.locator('.fixture-round-label').count(),15);await select(page,'라운드','30라운드');await ready(page);await select(page,'구단','FC 서울');await ready(page);assert.equal(await table.locator('tbody tr').count(),9);assert.equal(await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='fixtureRounds'&&row.args.league==='kleague').length),1);
  await select(page,'리그','K리그 2');await ready(page);await page.getByRole('combobox',{name:'라운드: 전체 라운드',exact:true}).waitFor();assert.equal(await page.getByRole('combobox',{name:'구단: 전체 구단',exact:true}).count(),1);assert.equal(await table.locator('tbody tr').count(),1);const before=await page.evaluate(()=>window.qa.reads.filter(row=>['fixtures','fixtureRounds'].includes(row.name)));await dataTab(page,'서버 모니터링');await dataTab(page,'경기 일정');await ready(page);assert.equal(await page.getByRole('combobox',{name:'라운드: 전체 라운드',exact:true}).count(),1);assert.deepEqual(await page.evaluate(()=>window.qa.reads.filter(row=>['fixtures','fixtureRounds'].includes(row.name))),before);
  for(const width of [1440,390,320]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.screenshot({path:path.join(artifacts,`fixture-rounds-${theme}-${width}.png`),fullPage:true});}assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',theme,initial:{monitoring:true,fixtureRounds:true}});
 await run(browser,'Fixture rounds errors show retry without pretending the season has no games',async page=>{
  await ready(page);await page.evaluate(()=>window.qa.fail.push('fixtureRounds'));await dataTab(page,'경기 일정');await page.locator('.data-section-heading').getByRole('button',{name:'새로고침',exact:true}).click();await ready(page);await page.getByText('QA 정보를 불러오지 못했어요 다시 시도해 주세요',{exact:true}).waitFor();assert.equal(await page.locator('.fixture-schedule-table').count(),0);assert.equal(await page.getByText('선택한 조건의 경기가 없어요',{exact:true}).count(),0);assert.deepEqual(await page.locator('.workspace-stats > .workspace-stat > strong').allTextContents(),['—','—','—','—']);await page.evaluate(()=>window.qa.fail=[]);await page.getByRole('button',{name:'다시 불러오기',exact:true}).click();await ready(page);assert.equal(await page.locator('.fixture-schedule-table tbody tr').count(),15);
 },{page:'data',initial:{monitoring:true,fixtureRounds:true}});
 for(const motion of ['no-preference','reduce'])await run(browser,`Stadium dropdown ${motion} floats without changing dialog scroll`,async page=>{
  await ready(page);await dataTab(page,'경기 일정');await ready(page);
  for(const [width,height] of [[1440,900],[967,667],[390,844],[390,568]]){
   await page.setViewportSize({width,height});const modal=await openFixture(page,0,true);
   assert.equal(await modal.evaluate(el=>getComputedStyle(el).animationName!=='none'),motion==='no-preference');
   await page.waitForFunction(()=>[...document.querySelectorAll('dialog[open]')].every(el=>el.getAnimations().every(a=>a.playState==='finished')));
   assert.equal(await modal.evaluate(el=>getComputedStyle(el).transform),'none');
   const trigger=modal.getByRole('combobox',{name:/^경기장:/});await trigger.scrollIntoViewIfNeeded();const before=await modal.evaluate(el=>({height:el.scrollHeight,top:el.scrollTop}));await trigger.click();const list=modal.getByRole('listbox',{name:'경기장',exact:true});await list.waitFor();
   assert.equal(await list.evaluate(el=>getComputedStyle(el).animationName!=='none'),motion==='no-preference');
   await page.waitForFunction(()=>[...document.querySelectorAll('[role="listbox"]')].every(el=>el.getAnimations().every(a=>a.playState==='finished')));
   assert.equal(await list.evaluate(el=>getComputedStyle(el).transform),'none');
   assert.ok((await modal.evaluate(el=>el.scrollHeight))<=before.height+1,`dialog scroll grew at ${width}x${height} (${motion})`);assert.equal(await modal.evaluate(el=>el.scrollTop),before.top);const box=await list.boundingBox();assert.ok(box.y>=0&&box.y+box.height<=height,JSON.stringify({box,width,height,motion}));assert.equal(await list.evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));}),true,'menu is not clipped by dialog');await page.screenshot({path:path.join(artifacts,`stadium-dropdown-${motion}-${width}-${height}.png`)});
   const area=list.locator('.seed-select__scrollArea');await area.hover();await page.mouse.wheel(0,500);await page.waitForFunction(()=>document.querySelector('[role="listbox"] .seed-select__scrollArea').scrollTop>0);await page.mouse.wheel(0,5000);await page.waitForFunction(()=>{const el=document.querySelector('[role="listbox"] .seed-select__scrollArea');return el.scrollTop+el.clientHeight>=el.scrollHeight-1;});await page.mouse.wheel(0,5000);await page.waitForTimeout(100);assert.equal(await modal.evaluate(el=>el.scrollTop),before.top);await page.keyboard.press('Escape');await list.waitFor({state:'hidden'});assert.equal(await modal.isVisible(),true);await trigger.click();await list.waitFor();await page.keyboard.press('End');await page.keyboard.press('Enter');await list.waitFor({state:'hidden'});assert.notEqual(await modal.locator('input[name="stadium"]').inputValue(),'stadium-0');await closeDialog(page);
  }
  assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'fixtures',initial:{monitoring:true,manyStadiums:true},context:{reducedMotion:motion}});
 for(const theme of ['light','dark'])await run(browser,`Fixture schedule ${theme} shows emblems, clean times and deduplicated stadiums without changing the current ID`,async page=>{
  await page.route('**/teams/team-0.webp',route=>route.fulfill({path:path.resolve('public/teams/seoul.webp'),contentType:'image/webp'}));await page.route('**/teams/team-5.webp',route=>route.fulfill({path:path.resolve('public/teams/suwon-bluewings.webp'),contentType:'image/webp'}));await ready(page);await dataTab(page,'경기 일정');await ready(page);const table=page.locator('.fixture-schedule-table'),rows=table.locator('tbody tr');assert.equal(await rows.count(),4);const badgeStyle=row=>row.locator('td').last().locator('.seed-badge__root').evaluate(el=>({background:getComputedStyle(el).backgroundColor,color:getComputedStyle(el).color}));for(let index=0;index<4;index++){const expected=await badgeStyle(rows.nth(index));const dialog=await openFixture(page,index);const badge=dialog.locator('.club-info-grid > div').filter({has:page.locator('dt').filter({hasText:/^상태$/})}).locator('.seed-badge__root');assert.equal(await badge.textContent(),await rows.nth(index).locator('td').last().textContent());assert.deepEqual(await badge.evaluate(el=>({background:getComputedStyle(el).backgroundColor,color:getComputedStyle(el).color})),expected);await closeDialog(page);}const scheduled=await badgeStyle(rows.nth(0)),finished=await badgeStyle(rows.nth(1));assert.notEqual(finished.background,scheduled.background);assert.notEqual(finished.color,scheduled.color);assert.deepEqual(await rows.locator('.fixture-row-trigger > span:last-child').allTextContents(),Array(4).fill('2026. 10. 19 (월) 09:00'));assert.equal(await table.getByRole('columnheader',{name:'스코어',exact:true}).count(),0);assert.deepEqual(await table.locator('.fixture-list-matchup').allTextContents(),Array(4).fill('T0서울vs수원T5'));await openFixture(page,1);await page.getByRole('dialog').locator('.fixture-matchup > strong').filter({hasText:'0 : 2'}).waitFor();await closeDialog(page);assert.equal(await table.locator('.fixture-list-matchup').first().evaluate(el=>{const teams=el.querySelectorAll('.fixture-team');return teams[0].firstElementChild.matches('.team-mark')&&teams[1].lastElementChild.matches('.team-mark')&&el.getBoundingClientRect().width>=400}),true);assert.equal(await table.locator('.team-mark img').count(),8);await page.waitForFunction(()=>[...document.querySelectorAll('.fixture-schedule-table img')].every(img=>img.complete&&img.naturalWidth>0));
  for(const width of [1440,390]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.screenshot({path:path.join(artifacts,`fixture-schedule-${theme}-${width}.png`),fullPage:true});}
  const modal=await openFixture(page,0,true);await modal.waitFor();const kickoff=modal.locator('input[name="kickoff"]');assert.equal(await kickoff.inputValue(),'2026. 10. 19 09:00');await pickFieldDate(modal,page,'경기 날짜','2026-10-24');assert.equal(await kickoff.inputValue(),'2026. 10. 24 09:00');await kickoff.fill('2026. 10. 24 14:00');for(const width of [1440,390]){await page.setViewportSize({width,height:1000});await modal.screenshot({path:path.join(artifacts,`fixture-edit-${theme}-${width}.png`)});}assert.equal(await modal.locator('.fixture-matchup .team-mark').count(),2);await modal.getByRole('combobox',{name:'경기장: 서울월드컵경기장',exact:true}).click();assert.deepEqual(await modal.getByRole('option').allTextContents(),['서울월드컵경기장','수원월드컵경기장']);await page.keyboard.press('Escape');assert.equal(await modal.locator('input[name="stadium"]').inputValue(),'stadium-0');assert.equal(await modal.locator('input[name="reason"]').count(),0);await modal.getByRole('button',{name:'수정 저장',exact:true}).click();await modal.waitFor({state:'hidden'});assert.equal(await page.evaluate(()=>window.qa.writes[0].args.p_stadium_id),'stadium-0');assert.equal(await page.evaluate(()=>window.qa.writes[0].args.p_latitude),37.56);assert.equal(await page.evaluate(()=>window.qa.writes[0].args.p_radius_meters),500);assert.equal(await page.evaluate(()=>window.qa.writes[0].args.p_reason),'관리자 경기 일정 수정');assert.equal(await page.evaluate(()=>window.qa.writes[0].args.p_kickoff_at),'2026-10-24T05:00:00.000Z');
  await openFixture(page,0,true);await select(modal,'경기장','수원월드컵경기장');await modal.getByRole('button',{name:'수정 저장',exact:true}).click();await modal.waitFor({state:'hidden'});assert.equal(await page.evaluate(()=>window.qa.writes[1].args.p_stadium_id),'stadium-1');assert.equal(await page.evaluate(()=>window.qa.writes[1].args.p_latitude),37.28);
 },{page:'data',theme,initial:{monitoring:true,fixtureSchedule:true}});
 for(const theme of ['light','dark'])await run(browser,`Fixture Korean ${theme} localizes missing venue names and enlarges the modal score`,async page=>{
  await ready(page);await dataTab(page,'경기 일정');await ready(page);const modal=await openFixture(page,1);await modal.getByText('탄천종합운동장',{exact:true}).waitFor();assert.equal(await modal.getByText('Tancheon Sports Complex (Seongnam)',{exact:true}).count(),0);const score=modal.locator('.fixture-matchup-score');assert.equal(await score.textContent(),'0 : 2');
  for(const width of [1440,390,320]){await page.setViewportSize({width,height:1000});assert.ok(await score.evaluate(el=>parseFloat(getComputedStyle(el).fontSize))>=28);const emblems=await modal.locator('.fixture-matchup .team-mark').evaluateAll(elements=>elements.map(el=>{const box=el.getBoundingClientRect();return box.top+box.height/2;}));assert.ok(Math.abs(emblems[0]-emblems[1])<1);assert.equal(await modal.evaluate(el=>el.scrollWidth<=el.clientWidth),true);await modal.screenshot({path:path.join(artifacts,`fixture-score-${theme}-${width}.png`)});}
  await modal.getByRole('button',{name:'일정 수정',exact:true}).click();await modal.getByRole('combobox',{name:'경기장: 탄천종합운동장',exact:true}).waitFor();await modal.getByRole('button',{name:'취소',exact:true}).click();await closeDialog(page);await openFixture(page,0);assert.equal(await modal.locator('.fixture-matchup-versus').textContent(),'VS');assert.equal(await modal.locator('.fixture-matchup-score').count(),0);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',theme,initial:{monitoring:true,fixtureSchedule:true,fixtureKorean:true}});
 for(const theme of ['light','dark'])await run(browser,`Fixture alignment ${theme} fixes emblem and name columns across different team lengths`,async page=>{
  await ready(page);await dataTab(page,'경기 일정');await ready(page);const matches=page.locator('.fixture-list-matchup');assert.equal(await matches.count(),4);assert.ok((await matches.allTextContents()).some(text=>text.includes('충북청주')));
  for(const width of [1440,390]){await page.setViewportSize({width,height:1000});if(width===390){assert.equal(await matches.first().isVisible(),false);assert.equal(await page.locator('.fixture-mobile-title:visible').count(),4);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.locator('.fixture-schedule-table').screenshot({path:path.join(artifacts,`fixture-alignment-${theme}-${width}.png`)});continue;}const positions=await matches.evaluateAll(elements=>elements.map(el=>{const parts=[el.querySelector('.fixture-team:first-child > .team-mark'),el.querySelector('.fixture-team:first-child > span:not(.team-mark)'),el.querySelector('.fixture-versus'),el.querySelector('.fixture-team:last-child > span:not(.team-mark)'),el.querySelector('.fixture-team:last-child > .team-mark')];return parts.map(part=>{const box=part.getBoundingClientRect();return {left:box.left,right:box.right,centre:box.top+box.height/2,width:box.width};});}));for(const row of positions){for(let i=0;i<row.length;i++){assert.ok(Math.abs(row[i].left-positions[0][i].left)<1);assert.ok(Math.abs(row[i].right-positions[0][i].right)<1);assert.ok(Math.abs(row[i].centre-row[2].centre)<1);}assert.equal(row[0].width,32);assert.equal(row[4].width,32);}assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await matches.first().locator('..').locator('..').locator('..').screenshot({path:path.join(artifacts,`fixture-alignment-${theme}-${width}.png`)});}
  assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',theme,initial:{monitoring:true,fixtureSchedule:true,fixtureAlignment:true}});
 for(const theme of ['light','dark'])await run(browser,`Fixture details ${theme} open from any cell, retain form edits and offer emblem team filters`,async page=>{
  await ready(page);await dataTab(page,'경기 일정');await ready(page);const rows=page.locator('.fixture-schedule-table tbody tr');assert.deepEqual(await page.locator('.fixture-schedule-table thead th').evaluateAll(nodes=>nodes.map(node=>{const copy=node.cloneNode(true);copy.querySelectorAll('.table-mobile-note').forEach(el=>el.remove());return copy.textContent;})),['경기 시간','리그','경기','상태']);assert.equal(await rows.getByRole('button',{name:'일정 수정',exact:true}).count(),0);
  const combo=page.getByRole('combobox',{name:'구단: 전체 구단',exact:true});await combo.click();const options=page.getByRole('listbox',{name:'구단',exact:true});assert.equal(await options.getByRole('option').count(),11);assert.equal(await options.locator('.team-mark img').count(),10);for(const label of ['K리그 1','K리그 2','리그 미분류'])assert.equal(await options.getByText(label,{exact:true}).count(),1);await options.getByRole('option',{name:'FC 서울',exact:true}).click();assert.equal(await page.getByRole('combobox',{name:'구단: FC 서울',exact:true}).locator('.team-mark img').count(),1);await ready(page);await select(page,'구단','전체 구단');await ready(page);
  const href=page.url(),reads=await page.evaluate(()=>window.qa.reads.length);await rows.first().locator('td').nth(1).click();const modal=page.getByRole('dialog',{name:'경기 일정 정보',exact:true});await modal.waitFor();assert.equal(page.url(),href);assert.equal(await page.evaluate(()=>window.qa.reads.length),reads);assert.equal(await modal.locator('.fixture-matchup .team-mark').count(),2);await modal.getByText('30라운드',{exact:true}).waitFor();await modal.getByText('서울월드컵경기장',{exact:true}).waitFor();assert.equal(await modal.locator('form').count(),0);
  for(const width of [1440,390,320]){await page.setViewportSize({width,height:1000});assert.equal(await modal.evaluate(el=>el.scrollWidth<=el.clientWidth),true);await modal.screenshot({path:path.join(artifacts,`fixture-details-${theme}-${width}.png`)});}
  await modal.getByRole('button',{name:'일정 수정',exact:true}).click();await select(modal,'경기장','수원월드컵경기장');await modal.getByRole('button',{name:'취소',exact:true}).click();assert.equal(await modal.locator('form').count(),0);await modal.getByRole('button',{name:'일정 수정',exact:true}).click();assert.equal(await modal.locator('input[name="stadium"]').inputValue(),'stadium-0');await select(modal,'경기장','수원월드컵경기장');await modal.locator('input[name="kickoff"]').fill('2026. 02. 30 14:00');await modal.getByRole('button',{name:'수정 저장',exact:true}).click();await modal.getByRole('alert').filter({hasText:'경기 시간과 경기장'}).waitFor();assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
  await modal.locator('input[name="kickoff"]').fill('2026. 10. 24 14:00');await page.evaluate(()=>window.qa.fail.push('admin_update_fixture_schedule'));await modal.getByRole('button',{name:'수정 저장',exact:true}).click();await modal.getByRole('alert').filter({hasText:'저장에 실패'}).waitFor();assert.equal(await modal.locator('input[name="stadium"]').inputValue(),'stadium-1');assert.equal(await modal.locator('input[name="kickoff"]').inputValue(),'2026. 10. 24 14:00');assert.equal(await modal.locator('input[name="reason"]').count(),0);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);await modal.getByRole('button',{name:'취소',exact:true}).click();await closeDialog(page);
  const trigger=rows.first().getByRole('button');await trigger.focus();await page.keyboard.press('Enter');await modal.waitFor();await page.keyboard.press('Escape');await modal.waitFor({state:'hidden'});assert.equal(await trigger.evaluate(el=>el===document.activeElement),true);
 },{page:'data',theme,initial:{monitoring:true,fixtureSchedule:true}});
 await run(browser,'Fixture detail viewers can inspect schedules without edit controls',async page=>{
  await ready(page);await dataTab(page,'경기 일정');await ready(page);const modal=await openFixture(page);await modal.getByText('서울월드컵경기장',{exact:true}).waitFor();assert.equal(await modal.getByRole('button',{name:'일정 수정',exact:true}).count(),0);await closeDialog(page);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',role:'viewer',initial:{monitoring:true}});
 await run(browser,'Club detail rows navigate from any cell, keep list filters and support history, keyboard and reload',async page=>{
  await ready(page);await dataTab(page,'구단 관리');await ready(page);await select(page,'리그','K리그 2');await page.getByRole('searchbox',{name:'구단명 검색',exact:true}).fill('수원');await ready(page);const table=page.getByRole('table');assert.equal(await table.locator('tbody tr').count(),1);await page.evaluate(()=>{window.savedClubTable=document.querySelector('.team-standings-table');window.teamPageMarker=true;});const catalogueReads=await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='catalogue').length);
  const cell=await table.locator('tbody tr td').last().boundingBox();await page.mouse.click(cell.x+cell.width/2,cell.y+cell.height/2);const detail=page.getByRole('region',{name:'구단 상세',exact:true});await detail.waitFor();await ready(page);assert.equal(new URL(page.url()).searchParams.get('team'),'team-5');assert.equal(new URL(page.url()).searchParams.get('tab'),'teams');assert.equal(await page.evaluate(()=>window.teamPageMarker),true,'Opening a row does not reload the app');assert.equal(await page.getByRole('dialog').count(),0);await detail.getByRole('heading',{name:'수원 삼성',exact:true}).waitFor();
  await page.goBack();await page.getByRole('searchbox',{name:'구단명 검색',exact:true}).waitFor();assert.equal(await page.getByRole('searchbox',{name:'구단명 검색',exact:true}).inputValue(),'수원');assert.equal(await page.getByRole('combobox',{name:'리그: K리그 2',exact:true}).count(),1);assert.equal(await page.evaluate(()=>window.savedClubTable===document.querySelector('.team-standings-table')),true);assert.equal(await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='catalogue').length),catalogueReads);
  await page.goForward();await detail.waitFor();await detail.getByRole('link',{name:'이전',exact:true}).click();await detail.waitFor({state:'hidden'});const link=page.getByRole('link',{name:'수원 삼성 상세 보기',exact:true});await link.focus();await page.keyboard.press('Enter');await detail.waitFor();await ready(page);await page.reload();await detail.waitFor();await ready(page);await detail.getByRole('heading',{name:'수원 삼성',exact:true}).waitFor();assert.equal(await page.getByRole('dialog').count(),0);assert.ok(await page.evaluate(()=>window.qa.reads.some(row=>row.name==='teamPlayers'&&row.args.teamId==='team-5')));
  await detail.getByRole('link',{name:'이전',exact:true}).click();await detail.waitFor({state:'hidden'});assert.equal(new URL(page.url()).searchParams.has('team'),false);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',initial:{monitoring:true}});
 await run(browser,'Club direct links handle missing teams without guessing or trapping navigation',async page=>{
  await ready(page);await page.goto(`${base}/preview-qa?page=data&tab=teams&team=unknown-team`);const detail=page.getByRole('region',{name:'구단 상세',exact:true});await detail.getByText('구단 정보를 찾을 수 없어요',{exact:true}).waitFor();assert.equal(await page.getByRole('dialog').count(),0);await detail.getByRole('button',{name:'이전',exact:true}).click();await detail.waitFor({state:'hidden'});await ready(page);await page.getByRole('combobox',{name:'리그: 전체 리그',exact:true}).waitFor();for(const league of ['K리그 1','K리그 2','리그 미분류'])await page.getByRole('table',{name:`2026 시즌 ${league} 구단 순위표`,exact:true}).waitFor();assert.equal(await page.getByRole('table').count(),3);assert.equal(new URL(page.url()).searchParams.has('team'),false);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',initial:{monitoring:true}});
 await run(browser,'Data history closes transient dialogs while preserving cached views',async page=>{
  await ready(page);await dataTab(page,'경기 일정');await ready(page);await openFixture(page);await page.goBack();await page.getByRole('heading',{name:'서버 모니터링',exact:true}).waitFor();assert.equal(await page.getByRole('dialog').count(),0);await page.goForward();await ready(page);assert.equal(await page.getByRole('dialog').count(),0);await dataTab(page,'동기화 관리');await ready(page);await page.getByRole('button',{name:'수동 동기화',exact:true}).click();await page.getByRole('dialog',{name:'수동 동기화',exact:true}).waitFor();await page.goBack();await ready(page);assert.equal(await page.getByRole('dialog').count(),0);await page.goForward();await ready(page);assert.equal(await page.getByRole('dialog').count(),0);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',initial:{monitoring:true}});
 for(const theme of ['light','dark'])await run(browser,`Player birth date ${theme} omits the trailing period for typed and calendar dates`,async page=>{
  await ready(page);await dataTab(page,'구단 관리');await ready(page);await page.getByRole('link',{name:'FC 서울 상세 보기',exact:true}).click();await ready(page);await page.getByRole('button',{name:'테스트 선수 0',exact:true}).click();const modal=page.getByRole('dialog',{name:'선수 정보',exact:true});assert.equal(await modal.locator('dl > div').filter({has:page.locator('dt').filter({hasText:'생년월일'})}).locator('dd').textContent(),'2000. 01. 02');await modal.getByRole('button',{name:'선수 정보 수정',exact:true}).click();const birth=modal.getByLabel('생년월일',{exact:true});assert.equal(await birth.inputValue(),'2000. 01. 02');await pickFieldDate(modal,page,'생년월일','1998-03-20');assert.equal(await birth.inputValue(),'1998. 03. 20');await birth.fill('2026. 02. 30');await modal.getByRole('button',{name:'수정 저장',exact:true}).click();await modal.getByRole('alert').filter({hasText:'생년월일을 확인'}).waitFor();assert.equal(await page.evaluate(()=>window.qa.writes.length),0);await birth.fill('1998. 03. 20');await modal.getByRole('button',{name:'수정 저장',exact:true}).click();await modal.getByRole('button',{name:'선수 정보 수정',exact:true}).waitFor();assert.deepEqual(await page.evaluate(()=>window.qa.writes[0].args.p_patch),{date_of_birth:'1998-03-20'});await modal.getByRole('button',{name:'선수 정보 수정',exact:true}).click();assert.equal(await birth.inputValue(),'1998. 03. 20');
  for(const width of [1440,390]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await birth.scrollIntoViewIfNeeded();await modal.locator('.birth-date-field').screenshot({path:path.join(artifacts,`birth-date-${theme}-${width}.png`)});}
 },{page:'data',theme,initial:{monitoring:true}});
 for(const theme of ['light','dark'])await run(browser,`Player edit action ${theme} sits at the right end of the player name row`,async page=>{
  await ready(page);await dataTab(page,'구단 관리');await ready(page);await page.getByRole('link',{name:'FC 서울 상세 보기',exact:true}).click();await ready(page);await page.getByRole('button',{name:'테스트 선수 0',exact:true}).click();const modal=page.getByRole('dialog',{name:'선수 정보',exact:true}),action=modal.getByRole('button',{name:'선수 정보 수정',exact:true}),name=modal.getByRole('heading',{name:'테스트 선수 0',exact:true});await modal.waitFor();assert.equal(await modal.locator('.club-player-name-row').getByRole('button',{name:'선수 정보 수정',exact:true}).count(),1);assert.equal(await modal.locator('.club-profile-actions').count(),0);
  for(const width of [1440,900,390,320]){await page.setViewportSize({width,height:1000});const buttonBox=await action.boundingBox(),nameBox=await name.boundingBox(),rowBox=await modal.locator('.club-player-name-row').boundingBox();assert.ok(Math.abs(buttonBox.x+buttonBox.width-rowBox.x-rowBox.width)<1);if(width>=900){assert.ok(buttonBox.x>=nameBox.x+nameBox.width);assert.ok(Math.abs(buttonBox.y+buttonBox.height/2-nameBox.y-nameBox.height/2)<1);}assert.equal(await modal.evaluate(el=>el.scrollWidth>el.clientWidth),false);if(width!==320)await modal.screenshot({path:path.join(artifacts,`player-edit-action-${theme}-${width}.png`)});}
  await action.click();await modal.getByRole('button',{name:'수정 저장',exact:true}).waitFor();assert.equal(await action.count(),0);await modal.getByRole('button',{name:'취소',exact:true}).click();await action.waitFor();await closeDialog(page);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'teams',theme,initial:{monitoring:true}});
 for(const theme of ['light','dark'])await run(browser,`Player position ${theme} selects Korean options inside the modal and saves the DB value`,async page=>{
  await ready(page);await dataTab(page,'구단 관리');await ready(page);await page.getByRole('link',{name:'FC 서울 상세 보기',exact:true}).click();await ready(page);await page.getByRole('button',{name:'테스트 선수 0',exact:true}).click();const modal=page.getByRole('dialog',{name:'선수 정보',exact:true});await modal.getByRole('button',{name:'선수 정보 수정',exact:true}).click();
  const combo=modal.getByRole('combobox',{name:/^포지션:/});assert.equal(await combo.getAttribute('aria-label'),'포지션: 골키퍼');assert.equal(await modal.locator('input[name="position"]').inputValue(),'Goalkeeper');await combo.click();assert.deepEqual(await modal.getByRole('option').allTextContents(),['골키퍼','수비수','미드필더','공격수']);await page.keyboard.press('Escape');await modal.getByRole('listbox').waitFor({state:'hidden'});assert.equal(await modal.isVisible(),true);
  await select(modal,'포지션','수비수');await modal.getByRole('button',{name:'취소',exact:true}).click();await modal.getByRole('button',{name:'선수 정보 수정',exact:true}).click();assert.equal(await combo.getAttribute('aria-label'),'포지션: 골키퍼');await combo.focus();await page.keyboard.press('ArrowDown');await modal.getByRole('listbox').waitFor();await page.keyboard.press('End');await page.keyboard.press('Enter');assert.equal(await combo.getAttribute('aria-label'),'포지션: 공격수');
  assert.equal(await modal.getByLabel('변경 사유',{exact:true}).count(),0);await modal.getByRole('button',{name:'수정 저장',exact:true}).click();await modal.getByRole('button',{name:'선수 정보 수정',exact:true}).waitFor();assert.deepEqual(await page.evaluate(()=>window.qa.writes[0].args.p_patch),{position:'Attacker'});assert.equal(await page.evaluate(()=>window.qa.writes[0].args.p_reason),'관리자 선수 정보 수정');await modal.getByText('공격수',{exact:true}).waitFor();await modal.getByRole('button',{name:'선수 정보 수정',exact:true}).click();assert.equal(await combo.getAttribute('aria-label'),'포지션: 공격수');await page.setViewportSize({width:390,height:1000});await auditDropdowns(page,modal);await combo.click();await modal.screenshot({path:path.join(artifacts,`player-position-${theme}-390.png`)});await page.keyboard.press('Escape');await modal.getByRole('button',{name:'취소',exact:true}).click();await closeDialog(page);await select(page,'포지션','공격수');assert.equal(await page.locator('.club-player-row').count(),1);
 },{page:'data',theme,initial:{monitoring:true}});
 for(const theme of ['light','dark'])await run(browser,`Player sorting ${theme} toggles every column, keeps unknowns last and preserves sort across filters and edits`,async page=>{
  await ready(page);await dataTab(page,'구단 관리');await ready(page);await page.getByRole('link',{name:'FC 서울 상세 보기',exact:true}).click();await ready(page);const table=page.locator('.club-roster-table'),headers=table.locator('thead th'),rows=table.locator('tbody tr'),numeric=index=>rows.locator(`td:nth-of-type(${index})`).allTextContents();assert.equal(await headers.getByRole('button').count(),7);const reads=await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='teamPlayers').length);
  for(const [column,cell,firstDirection] of [[1,1,'asc'],[3,3,'desc'],[4,4,'desc'],[5,5,'desc']]){for(const direction of [firstDirection,firstDirection==='asc'?'desc':'asc']){await headers.nth(column).getByRole('button').click();const values=await numeric(cell),known=values.filter(value=>value!=='—').map(Number),ordered=[...known].sort((a,b)=>direction==='asc'?a-b:b-a);assert.deepEqual(known,ordered);if(values.includes('—'))assert.equal(values.at(-1),'—');assert.equal(await headers.nth(column).getAttribute('aria-sort'),direction==='asc'?'ascending':'descending');assert.equal(await table.locator('thead th[aria-sort="ascending"],thead th[aria-sort="descending"]').count(),1);}}
  await headers.nth(0).getByRole('button').click();const names=await rows.locator('.club-player-label > span:first-child').allTextContents();assert.deepEqual(names,[...names].sort((a,b)=>a.localeCompare(b,'ko',{numeric:true})));await headers.nth(0).getByRole('button').click();assert.deepEqual(await rows.locator('.club-player-label > span:first-child').allTextContents(),[...names].reverse());
  await headers.nth(2).getByRole('button').click();assert.deepEqual(await numeric(2),['골키퍼','수비수','수비수','미드필더','미드필더','공격수']);await headers.nth(2).getByRole('button').click();assert.deepEqual(await numeric(2),['공격수','미드필더','미드필더','수비수','수비수','골키퍼']);await headers.nth(6).getByRole('button').click();assert.equal((await numeric(6)).at(-1),'제외');await headers.nth(6).getByRole('button').click();assert.equal((await numeric(6))[0],'제외');assert.equal(await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='teamPlayers').length),reads);
  await headers.nth(4).getByRole('button').click();await select(page,'포지션','수비수');assert.deepEqual(await numeric(4),['3','2']);const search=page.getByRole('searchbox',{name:'선수명 · 등번호 검색',exact:true});await search.fill('테스트 선수 1');assert.equal(await rows.count(),1);await search.fill('');assert.deepEqual(await numeric(4),['3','2']);await select(page,'포지션','전체 포지션');
  for(const width of [1440,390]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.equal(await headers.locator('.table-sort').evaluateAll(elements=>elements.every(el=>el.scrollWidth<=el.clientWidth)),true);await page.getByRole('region',{name:'구단 상세',exact:true}).screenshot({path:path.join(artifacts,`player-sorting-${theme}-${width}.png`)});}
  await table.getByRole('button',{name:'테스트 선수 0',exact:true}).click();const modal=page.getByRole('dialog',{name:'선수 정보',exact:true});await modal.getByRole('button',{name:'선수 정보 수정',exact:true}).click();await modal.getByLabel('득점',{exact:true}).fill('30');await modal.getByRole('button',{name:'수정 저장',exact:true}).click();await modal.getByRole('button',{name:'선수 정보 수정',exact:true}).waitFor();await closeDialog(page);await ready(page);assert.equal(await rows.first().locator('.club-player-label > span:first-child').textContent(),'테스트 선수 0');assert.equal(await headers.nth(4).getAttribute('aria-sort'),'descending');await page.setViewportSize({width:1440,height:1000});await headers.nth(1).getByRole('button').focus();await page.keyboard.press('Enter');assert.equal(await headers.nth(1).getAttribute('aria-sort'),'ascending');assert.equal(await page.evaluate(()=>window.qa.writes.length),1);
 },{page:'data',theme,initial:{monitoring:true,playerSorting:true}});
 for(const theme of ['light','dark'])await run(browser,`Player row hover ${theme} clears pointer focus styling and preserves keyboard focus`,async page=>{
  await ready(page);await dataTab(page,'구단 관리');await ready(page);await page.getByRole('link',{name:'FC 서울 상세 보기',exact:true}).click();await ready(page);const rows=page.locator('.club-player-row');const style=row=>row.evaluate(el=>({background:getComputedStyle(el).backgroundColor,outline:getComputedStyle(el).outline,outlineWidth:getComputedStyle(el).outlineWidth,keyboard:el.matches(':has(:focus-visible)')}));
  await page.mouse.move(0,0);const normal=await style(rows.nth(1)),base=normal.background;await rows.first().hover();assert.notEqual((await style(rows.first())).background,base);assert.equal((await style(rows.first())).outline,normal.outline);await rows.nth(2).hover();assert.equal((await style(rows.first())).background,base);
  await rows.first().locator('td').first().click();const modal=page.getByRole('dialog',{name:'선수 정보',exact:true});await modal.waitFor();await modal.getByRole('button',{name:'닫기',exact:true}).click();await modal.waitFor({state:'hidden'});await page.waitForFunction(()=>document.activeElement?.getAttribute('data-player-key')==='kleague:100');await rows.nth(2).hover();assert.equal((await style(rows.first())).outline,normal.outline);assert.equal((await style(rows.first())).background,base);assert.notEqual((await style(rows.nth(2))).background,base);
  await page.keyboard.press('Tab');await page.waitForFunction(()=>document.activeElement?.getAttribute('data-player-key')==='kleague:101');assert.equal((await style(rows.nth(1))).keyboard,true);assert.equal((await style(rows.nth(1))).outlineWidth,'2px');await page.keyboard.press('Enter');await modal.waitFor();await modal.getByRole('heading',{name:'테스트 선수 1',exact:true}).waitFor();await page.keyboard.press('Escape');await modal.waitFor({state:'hidden'});assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',theme,initial:{monitoring:true}});
 for(const theme of ['light','dark'])await run(browser,`Player name review ${theme} identifies the provider, shows rank and edits in a modal`,async page=>{
  await ready(page);await dataTab(page,'구단 관리');await ready(page);await page.getByRole('link',{name:'FC 서울 상세 보기',exact:true}).click();const detail=page.getByRole('region',{name:'구단 상세',exact:true});await ready(page);assert.equal(await detail.locator('.club-current-rank strong').textContent(),'5위');assert.equal(await detail.locator('tbody tr').count(),6);assert.equal(await detail.locator('.club-name-notice strong').textContent(),'1명');assert.equal(await detail.locator('tbody tr').filter({hasText:'Manual English Player'}).getByText('한글 이름 미등록',{exact:true}).count(),0);
  for(const width of [1440,768,390,320]){await page.setViewportSize({width,height:1000});const heading=await detail.locator('.club-detail-heading').boundingBox(),rank=await detail.locator('.club-current-rank').boundingBox();assert.ok(Math.abs(heading.x+heading.width-rank.x-rank.width)<1,'Rank stays at the right edge');assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);if(width===1440||width===390)await detail.locator('.club-detail-heading').screenshot({path:path.join(artifacts,`club-rank-${theme}-${width}.png`)});}
  await detail.getByRole('button',{name:'미등록 선수 보기',exact:true}).click();assert.equal(await detail.locator('tbody tr').count(),1);assert.equal(await detail.getByRole('button',{name:'전체 선수 보기',exact:true}).getAttribute('aria-pressed'),'true');const href=page.url(),reads=await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='teamPlayers').length);await detail.locator('.club-roster-table tbody tr th').first().click();const modal=page.getByRole('dialog',{name:'선수 정보',exact:true});await modal.waitFor();assert.equal(page.url(),href);assert.equal(await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='teamPlayers').length),reads);assert.equal(await modal.getByText('데이터 출처',{exact:true}).count(),0);await modal.screenshot({path:path.join(artifacts,`provider-player-${theme}-320.png`)});
  await modal.getByRole('button',{name:'선수 정보 수정',exact:true}).click();await modal.getByLabel('한글 이름',{exact:true}).fill('새로 등록한 선수');assert.equal(await modal.getByLabel('변경 사유',{exact:true}).count(),0);await modal.getByRole('button',{name:'수정 저장',exact:true}).click();await modal.getByRole('heading',{name:'새로 등록한 선수',exact:true}).waitFor();await modal.getByRole('alert').filter({hasText:'저장했어요'}).waitFor();await page.keyboard.press('Escape');await modal.waitFor({state:'hidden'});await ready(page);assert.equal(await detail.locator('.club-name-notice strong').textContent(),'0명');assert.equal(await detail.locator('tbody tr').count(),0);await detail.getByRole('button',{name:'전체 선수 보기',exact:true}).click();assert.equal(await detail.locator('tbody tr').count(),6);assert.equal(await detail.locator('.club-name-notice').count(),0);await detail.getByRole('button',{name:'새로 등록한 선수',exact:true}).waitFor();const write=await page.evaluate(()=>window.qa.writes[0]);assert.equal(write.name,'admin_save_team_player');assert.deepEqual(write.args.p_patch,{display_name_ko:'새로 등록한 선수'});
  await detail.locator('.club-roster-table tbody tr').filter({hasText:'Manual English Player'}).locator('th').click();await modal.waitFor();assert.equal(await modal.getByText('데이터 출처',{exact:true}).count(),0);assert.equal(await modal.getByText('한글 이름 미등록',{exact:true}).count(),0);await modal.getByRole('button',{name:'닫기',exact:true}).click();await modal.waitFor({state:'hidden'});await page.waitForFunction(()=>document.activeElement?.getAttribute('data-player-key')==='kleague:105');
 },{page:'data',theme,initial:{monitoring:true}});
 for(const theme of ['light','dark'])await run(browser,`Club name review ${theme} separates card hover from selection and opens editable player details from each row`,async page=>{
  await ready(page);await dataTab(page,'구단 관리');await ready(page);
  const names=page.getByRole('button',{name:'한글 이름 미등록 선수 목록 보기',exact:true}),empty=page.getByRole('button',{name:'선수단 미등록 구단 목록 보기',exact:true}),style=button=>button.evaluate(el=>({background:getComputedStyle(el).backgroundColor,outline:getComputedStyle(el).outlineWidth,shadow:getComputedStyle(el).boxShadow}));
  await page.mouse.move(0,0);const normal=await style(names);await names.hover();assert.notEqual((await style(names)).background,normal.background);assert.equal((await style(names)).outline,'0px');await empty.hover();assert.equal((await style(names)).background,normal.background);await names.click();await page.mouse.move(0,0);assert.equal(await names.getAttribute('aria-pressed'),'true');assert.equal((await style(names)).outline,'0px');assert.equal((await style(names)).shadow,'none');
  const table=page.locator('.club-name-review-table');assert.equal(await table.locator('tbody tr').count(),3);assert.deepEqual(await table.locator('tbody tr td:first-of-type').allTextContents(),['T0FC 서울','T1테스트 구단 1','T5수원 삼성']);assert.equal(await table.getByText('Manual English Player',{exact:true}).count(),0);const search=page.getByRole('searchbox',{name:'선수명 · 구단명 검색',exact:true});await search.fill('서울');assert.equal(await table.locator('tbody tr').count(),1);await search.fill('');
  for(const width of [1440,390]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.screenshot({path:path.join(artifacts,`club-name-review-${theme}-${width}.png`),fullPage:true});}
  await table.locator('tbody tr').first().locator('td').first().click();const modal=page.getByRole('dialog',{name:'선수 정보',exact:true});await modal.waitFor();await modal.getByRole('button',{name:'선수 정보 수정',exact:true}).click();await modal.getByLabel('한글 이름',{exact:true}).fill('이름 번역 완료');await modal.getByRole('button',{name:'수정 저장',exact:true}).click();await modal.getByRole('heading',{name:'이름 번역 완료',exact:true}).waitFor();await closeDialog(page);await ready(page);assert.equal(await table.locator('tbody tr').count(),2);assert.equal(await names.locator('strong > span[aria-hidden="true"]').textContent(),'2');await page.waitForFunction(()=>document.activeElement?.tagName==='H2');
  await empty.click();assert.equal(await names.getAttribute('aria-pressed'),'false');assert.equal(await empty.getAttribute('aria-pressed'),'true');await names.click();await page.getByRole('button',{name:'전체 구단 보기',exact:true}).click();assert.equal(await names.getAttribute('aria-pressed'),'false');await select(page,'리그','K리그 2');await ready(page);await names.click();assert.equal(await table.locator('tbody tr').count(),1);assert.equal(await table.locator('tbody tr td').first().textContent(),'T5수원 삼성');
  await page.setViewportSize({width:1440,height:1000});await names.focus();await page.keyboard.press('Tab');assert.equal(await empty.evaluate(el=>el===document.activeElement&&el.matches(':focus-visible')),true);assert.equal((await style(empty)).outline,'2px');assert.equal(await page.evaluate(()=>window.qa.writes.length),1);
 },{page:'data',theme,initial:{monitoring:true,clubSummary:true}});
 await run(browser,'Club name review handles missing detail reads and ignores a response after leaving the list',async page=>{
  await ready(page);await dataTab(page,'구단 관리');await ready(page);await page.getByRole('button',{name:'한글 이름 미등록 선수 목록 보기',exact:true}).click();await page.evaluate(()=>window.qa.fail.push('teamPlayers'));await page.locator('.club-name-review-table tbody tr').first().click();await page.getByRole('alert').filter({hasText:'불러오지 못했어요'}).waitFor();assert.equal(await page.getByRole('dialog').count(),0);
  await page.evaluate(()=>{window.qa.fail=[];window.qa.delay=400;});await page.locator('.club-name-review-table tbody tr').first().click();await dataTab(page,'서버 모니터링');await page.waitForTimeout(500);assert.equal(await page.getByRole('dialog').count(),0);await dataTab(page,'구단 관리');await ready(page);assert.equal(await page.locator('.club-name-review-table tbody tr').count(),3);assert.equal(await page.getByRole('dialog').count(),0);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',initial:{monitoring:true,clubSummary:true}});
 await run(browser,'Club name review viewers can inspect players without edit access',async page=>{
  await ready(page);await dataTab(page,'구단 관리');await ready(page);await page.getByRole('button',{name:'한글 이름 미등록 선수 목록 보기',exact:true}).click();await page.locator('.club-name-review-table tbody tr').first().getByRole('button').focus();await page.keyboard.press('Enter');const modal=page.getByRole('dialog',{name:'선수 정보',exact:true});await modal.waitFor();assert.equal(await modal.getByRole('button',{name:'선수 정보 수정',exact:true}).count(),0);await page.mouse.click(8,8);await modal.waitFor({state:'hidden'});assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',role:'viewer',initial:{monitoring:true,clubSummary:true}});
 await run(browser,'Club name review zero is an explicit empty list',async page=>{
  await ready(page);await dataTab(page,'구단 관리');await ready(page);const card=page.getByRole('button',{name:'한글 이름 미등록 선수 목록 보기',exact:true});assert.equal(await card.locator('strong > span[aria-hidden="true"]').textContent(),'0');await card.click();await page.getByText('한글 이름 미등록 선수가 없어요',{exact:true}).waitFor();assert.equal(await page.locator('.club-name-review-table').count(),0);
 },{page:'data',initial:{monitoring:true,clubSummary:true,clubNamesEmpty:true}});
 for(const theme of ['light','dark'])await run(browser,`Club all leagues ${theme} shows both standings, combined cards and the matching empty squads without refetching`,async page=>{
  await ready(page);await dataTab(page,'구단 관리');await ready(page);await page.getByRole('combobox',{name:'리그: 전체 리그',exact:true}).waitFor();
  const first=page.getByRole('table',{name:'2026 시즌 K리그 1 구단 순위표',exact:true}),second=page.getByRole('table',{name:'2026 시즌 K리그 2 구단 순위표',exact:true}),unknown=page.getByRole('table',{name:'2026 시즌 리그 미분류 구단 순위표',exact:true}),values=()=>page.locator('.workspace-stats > .workspace-stat > strong > span[aria-hidden="true"]').allTextContents();
  assert.equal(await first.locator('tbody tr').count(),5);assert.equal(await second.locator('tbody tr').count(),4);assert.equal(await unknown.locator('tbody tr').count(),1);assert.deepEqual(await values(),['10','18','3','7']);
  const card=page.getByRole('button',{name:'선수단 미등록 구단 목록 보기',exact:true});await card.click();assert.equal(await first.locator('tbody tr').count(),3);assert.equal(await second.locator('tbody tr').count(),3);assert.equal(await unknown.locator('tbody tr').count(),1);await page.getByRole('link',{name:'테스트 구단 6 상세 보기',exact:true}).click();await ready(page);await page.getByText('등록된 선수 정보가 없어요',{exact:true}).waitFor();await page.getByRole('link',{name:'이전',exact:true}).click();await ready(page);assert.equal(await card.getAttribute('aria-pressed'),'true');await page.getByRole('button',{name:'전체 구단 보기',exact:true}).click();
  await select(page,'리그','K리그 2');await ready(page);assert.equal(await first.count(),0);assert.equal(await second.locator('tbody tr').count(),4);assert.deepEqual(await values(),['4','6','1','3']);await select(page,'리그','전체 리그');await ready(page);assert.deepEqual(await values(),['10','18','3','7']);assert.equal(await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='clubPlayers').length),1);
  const search=page.getByRole('searchbox',{name:'구단명 검색',exact:true});await search.fill('FC 서울');assert.equal(await page.getByRole('table').count(),1);assert.deepEqual(await values(),['10','18','3','7']);await search.fill('');for(const width of [1440,390]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.screenshot({path:path.join(artifacts,`club-all-${theme}-${width}.png`),fullPage:true});}assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',theme,initial:{monitoring:true,clubSummary:true}});
 for(const theme of ['light','dark'])await run(browser,`Club summary ${theme} scopes real roster counts, caches across menus and updates after a name edit`,async page=>{
  await ready(page);assert.equal(await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='clubPlayers').length),0);
  await dataTab(page,'구단 관리');await ready(page);await select(page,'리그','K리그 1');await ready(page);
  const values=()=>page.locator('.workspace-stats > .workspace-stat > strong > span[aria-hidden="true"]').allTextContents();
  assert.deepEqual(await page.locator('.workspace-stats > .workspace-stat > span').allTextContents(),['등록 구단','전체 선수','한글 이름 미등록 선수','선수단 미등록 구단']);assert.deepEqual(await values(),['5','12','2','3']);
  await page.getByRole('searchbox',{name:'구단명 검색',exact:true}).fill('FC 서울');assert.deepEqual(await values(),['5','12','2','3']);await page.getByRole('searchbox',{name:'구단명 검색',exact:true}).fill('');
  await select(page,'리그','K리그 2');await ready(page);assert.deepEqual(await values(),['4','6','1','3']);await select(page,'리그','리그 미분류');await ready(page);assert.deepEqual(await values(),['1','0','0','1']);await select(page,'리그','K리그 1');await ready(page);
  await dataTab(page,'서버 모니터링');await dataTab(page,'구단 관리');await ready(page);assert.deepEqual(await values(),['5','12','2','3']);assert.equal(await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='clubPlayers').length),1);
  await page.getByRole('link',{name:'FC 서울 상세 보기',exact:true}).click();await ready(page);await page.getByRole('button',{name:/^New SportsMonks Player/}).click();const modal=page.getByRole('dialog',{name:'선수 정보',exact:true});await modal.getByRole('button',{name:'선수 정보 수정',exact:true}).click();await modal.getByLabel('한글 이름',{exact:true}).fill('새 선수');await modal.getByRole('button',{name:'수정 저장',exact:true}).click();await modal.getByRole('button',{name:'선수 정보 수정',exact:true}).waitFor();await closeDialog(page);await page.getByRole('link',{name:'이전',exact:true}).click();await ready(page);assert.deepEqual(await values(),['5','12','1','3']);assert.equal(await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='clubPlayers').length),2);
  for(const width of [1440,390,320]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.locator('.workspace-stats').screenshot({path:path.join(artifacts,`club-summary-${theme}-${width}.png`)});}
  assert.equal(await page.evaluate(()=>window.qa.writes.length),1);
 },{page:'data',theme,initial:{monitoring:true,clubSummary:true}});
 await run(browser,'Club summary errors remain unknown and can be retried without hiding the club list',async page=>{
  await ready(page);await page.evaluate(()=>window.qa.fail.push('clubPlayers'));await dataTab(page,'구단 관리');await ready(page);await select(page,'리그','K리그 1');await ready(page);
  assert.deepEqual(await page.locator('.workspace-stats > .workspace-stat > strong').allTextContents(),['55개','—','—','—']);assert.equal(await page.locator('.team-standings-table tbody tr').count(),5);await page.getByText('QA 정보를 불러오지 못했어요 다시 시도해 주세요',{exact:true}).waitFor();await page.evaluate(()=>window.qa.fail=[]);await page.getByRole('button',{name:'다시 불러오기',exact:true}).click();await ready(page);assert.deepEqual(await page.locator('.workspace-stats > .workspace-stat > strong > span[aria-hidden="true"]').allTextContents(),['5','12','2','3']);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',initial:{monitoring:true,clubSummary:true}});
 for(const theme of ['light','dark'])await run(browser,`Club empty cards ${theme} reveal the exact clubs, preserve the filter through detail navigation and reset cleanly`,async page=>{
  await ready(page);await dataTab(page,'구단 관리');await ready(page);await select(page,'리그','K리그 1');await ready(page);const card=page.getByRole('button',{name:'선수단 미등록 구단 목록 보기',exact:true}),search=page.getByRole('searchbox',{name:'구단명 검색',exact:true});
  await search.fill('FC 서울');await card.focus();await page.keyboard.press('Enter');assert.equal(await card.getAttribute('aria-pressed'),'true');assert.equal(await search.inputValue(),'');assert.deepEqual(await page.locator('.team-standings-table tbody .standings-team-link').allTextContents(),['T4테스트 구단 4','T3테스트 구단 3','T2테스트 구단 2']);
  await page.getByRole('link',{name:'테스트 구단 2 상세 보기',exact:true}).click();await ready(page);await page.getByText('등록된 선수 정보가 없어요',{exact:true}).waitFor();await page.getByRole('link',{name:'이전',exact:true}).click();await ready(page);assert.equal(await card.getAttribute('aria-pressed'),'true');assert.equal(await page.locator('.team-standings-table tbody tr').count(),3);
  await dataTab(page,'서버 모니터링');await dataTab(page,'구단 관리');await ready(page);assert.equal(await page.locator('.team-standings-table tbody tr').count(),3);assert.equal(await page.evaluate(()=>window.qa.reads.filter(row=>row.name==='clubPlayers').length),1);
  for(const width of [1440,390]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.screenshot({path:path.join(artifacts,`club-empty-${theme}-${width}.png`),fullPage:true});}
  await page.getByRole('button',{name:'전체 구단 보기',exact:true}).click();assert.equal(await card.getAttribute('aria-pressed'),'false');assert.equal(await page.locator('.team-standings-table tbody tr').count(),5);await card.click();await card.click();assert.equal(await page.locator('.team-standings-table tbody tr').count(),5);await card.click();await select(page,'리그','K리그 2');await ready(page);assert.equal(await card.getAttribute('aria-pressed'),'false');assert.equal(await page.locator('.team-standings-table tbody tr').count(),4);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',theme,initial:{monitoring:true,clubSummary:true}});
 await run(browser,'Club empty cards never treat failed roster reads as empty teams and show genuine zero matches explicitly',async page=>{
  await ready(page);await dataTab(page,'구단 관리');await ready(page);await select(page,'리그','K리그 1');await ready(page);const card=page.getByRole('button',{name:'선수단 미등록 구단 목록 보기',exact:true});await card.click();await page.getByText('선수단 미등록 구단이 없어요',{exact:true}).waitFor();await page.getByRole('button',{name:'전체 구단 보기',exact:true}).click();assert.equal(await page.locator('.team-standings-table tbody tr').count(),5);
  await card.click();await page.evaluate(()=>window.qa.fail.push('clubPlayers'));await page.locator('.data-section-heading').getByRole('button',{name:'새로고침',exact:true}).click();await ready(page);assert.equal(await card.isDisabled(),true);assert.equal(await page.getByText('선수단 미등록 구단이 없어요',{exact:true}).count(),0);await page.getByText('QA 정보를 불러오지 못했어요 다시 시도해 주세요',{exact:true}).waitFor();await page.getByRole('button',{name:'전체 구단 보기',exact:true}).click();assert.equal(await page.locator('.team-standings-table tbody tr').count(),5);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',initial:{monitoring:true}});
 for(const theme of ['light','dark']){
  await run(browser,`Club standings ${theme} sorts within leagues, preserves missing stats and opens full detail pages`,async page=>{
   await ready(page);await dataTab(page,'구단 관리');await ready(page);await select(page,'리그','K리그 1');await ready(page);
   const first=page.getByRole('table',{name:'2026 시즌 K리그 1 구단 순위표',exact:true}),second=page.getByRole('table',{name:'2026 시즌 K리그 2 구단 순위표',exact:true}),unknown=page.getByRole('table',{name:'2026 시즌 리그 미분류 구단 순위표',exact:true});
   assert.deepEqual(await first.locator('thead th').allTextContents(),['순위','구단','경기','승','무','패','득점','실점','득실차','승점']);
   assert.equal(await page.getByRole('table').count(),1);assert.equal(await second.count(),0);assert.deepEqual(await first.locator('.standings-rank-value').allTextContents(),['1','2','3','4','5']);
   assert.equal(await first.locator('tbody tr').first().locator('td').nth(7).textContent(),'0');
   await first.getByRole('link',{name:'테스트 구단 4 상세 보기',exact:true}).click();const club=page.getByRole('region',{name:'구단 상세',exact:true});await club.getByRole('button',{name:'팀 정보',exact:true}).click();await club.getByText('team-4',{exact:true}).waitFor();assert.equal(await page.getByRole('dialog').count(),0);await club.getByRole('link',{name:'이전',exact:true}).click();await club.waitFor({state:'hidden'});
   await page.getByRole('searchbox',{name:'구단명 검색',exact:true}).fill('FC 서울');assert.equal(await page.getByRole('table').count(),1);assert.deepEqual(await first.locator('.standings-rank-value').allTextContents(),['5']);await page.getByRole('searchbox',{name:'구단명 검색',exact:true}).fill('');
   await select(page,'리그','K리그 2');assert.equal(await page.getByRole('table').count(),1);assert.deepEqual(await second.locator('.standings-rank-value').allTextContents(),['1','2','3','4']);assert.equal(await second.getByRole('button').count(),0);assert.equal(await second.getByRole('link',{name:'수원 삼성 상세 보기',exact:true}).count(),1);
   await select(page,'리그','리그 미분류');assert.equal(await unknown.locator('.number-cell').filter({hasText:'—'}).count(),9);assert.equal(await unknown.getByRole('button').count(),0);
   await select(page,'리그','K리그 1');await page.screenshot({path:path.join(artifacts,`club-standings-${theme}.png`),fullPage:true});assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
  },{page:'data',theme,initial:{monitoring:true}});
 }
 await run(browser,'Official membership invalid JSON shows a dismissible Toast inside the dialog',async page=>{
  await page.getByRole('button',{name:'공식 소속 변경',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'공식 소속 변경',exact:true});
  await dialog.getByLabel('확인 자료 붙여넣기',{exact:true}).fill('{');
  await dialog.getByRole('button',{name:'변경 내용 확인',exact:true}).click();
  const toast=dialog.locator('.app-toast');
  await toast.getByRole('alert').filter({hasText:'선수단 확인 자료의 JSON 형식을 확인해 주세요'}).waitFor();
  await toast.getByRole('button',{name:'알림 닫기',exact:true}).click();
  await toast.waitFor({state:'hidden'});
  assert.equal(await dialog.isVisible(),true);
  await dialog.getByRole('button',{name:'변경 내용 확인',exact:true}).click();
  await toast.getByRole('alert').waitFor();
  assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',tab:'teams',role:'super_admin',initial:{monitoring:true,environment:'production'}});
 await run(browser,'Club standings viewers can inspect full details without mutation controls',async page=>{
  await ready(page);await dataTab(page,'구단 관리');await ready(page);assert.equal(await page.getByRole('button',{name:/선수단 동기화$/}).count(),0);await page.getByRole('link',{name:'FC 서울 상세 보기',exact:true}).click();const detail=page.getByRole('region',{name:'구단 상세',exact:true});assert.equal(await page.getByRole('dialog').count(),0);await ready(page);await detail.getByRole('button',{name:'테스트 선수 0',exact:true}).click();const modal=page.getByRole('dialog',{name:'선수 정보',exact:true});await modal.waitFor();assert.equal(await modal.getByRole('button',{name:'선수 정보 수정',exact:true}).count(),0);await modal.getByRole('button',{name:'닫기',exact:true}).click();await modal.waitFor({state:'hidden'});await detail.getByRole('button',{name:'팀 정보',exact:true}).click();assert.equal(await detail.getByRole('button',{name:'팀 정보 수정',exact:true}).count(),0);assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',role:'viewer',initial:{monitoring:true}});
 for(const theme of ['light','dark'])await run(browser,`Team details ${theme} show complete labels, roster and validated edits`,async page=>{
  await ready(page);await dataTab(page,'구단 관리');await ready(page);await page.getByRole('link',{name:'FC 서울 상세 보기',exact:true}).click();const detail=page.getByRole('region',{name:'구단 상세',exact:true});assert.equal(await page.getByRole('dialog').count(),0);await ready(page);assert.equal(await detail.locator('tbody tr').count(),6);await detail.screenshot({path:path.join(artifacts,`team-roster-${theme}-1440.png`)});
  await select(page,'포지션','골키퍼');assert.equal(await detail.locator('tbody tr').count(),1);assert.equal(await detail.locator('tbody tr td').first().textContent(),'0');await select(page,'포지션','전체 포지션');await detail.getByRole('searchbox').fill('아주 긴');assert.equal(await detail.locator('tbody tr').count(),1);await detail.getByRole('searchbox').fill('');
  await detail.getByRole('button',{name:'테스트 선수 0',exact:true}).click();const modal=page.getByRole('dialog',{name:'선수 정보',exact:true});await modal.waitFor();await modal.getByRole('button',{name:'선수 정보 수정',exact:true}).click();await modal.getByLabel('키 (cm)',{exact:true}).fill('20');assert.equal(await modal.getByLabel('변경 사유',{exact:true}).count(),0);await modal.getByRole('button',{name:'수정 저장',exact:true}).click();await page.getByRole('alert').filter({hasText:'키에'}).waitFor();assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
  await modal.getByLabel('키 (cm)',{exact:true}).fill('185');await modal.getByRole('button',{name:'수정 저장',exact:true}).click();await modal.getByText('185cm',{exact:true}).waitFor();const playerWrite=await page.evaluate(()=>window.qa.writes[0]);assert.equal(playerWrite.name,'admin_save_team_player');assert.equal(playerWrite.args.p_team_id,'team-0');assert.equal(playerWrite.args.p_season,2026);assert.equal(playerWrite.args.p_league_id,'kleague');assert.deepEqual(playerWrite.args.p_patch,{height:185});
  await modal.getByRole('button',{name:'닫기',exact:true}).click();await modal.waitFor({state:'hidden'});await detail.getByRole('button',{name:'팀 정보',exact:true}).click();await detail.getByRole('button',{name:'팀 정보 수정',exact:true}).click();await detail.getByLabel('구단 이름',{exact:true}).fill('FC 서울 아주 긴 구단 이름 전체');await detail.getByLabel('변경 사유',{exact:true}).fill('구단 이름 표기 보정');await detail.getByRole('button',{name:'수정 저장',exact:true}).click();await detail.getByRole('button',{name:'팀 정보 수정',exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.qa.writes[1].name),'admin_update_team_profile');assert.equal(await page.evaluate(()=>window.qa.writes[1].args.p_patch.name),'FC 서울 아주 긴 구단 이름 전체');
  for(const width of [1440,768,390,320]){await page.setViewportSize({width,height:1000});assert.equal(await detail.evaluate(el=>el.scrollWidth<=el.clientWidth),true,`Detail page fits ${width}`);assert.equal(await detail.locator('dt').evaluateAll(elements=>elements.every(el=>el.scrollWidth<=el.clientWidth)),true);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);if(width!==768)await detail.screenshot({path:path.join(artifacts,`team-info-${theme}-${width}.png`)});}
  await detail.getByRole('button',{name:'선수 목록',exact:true}).click();await ready(page);assert.equal(await detail.evaluate(el=>el.scrollWidth<=el.clientWidth),true);assert.ok((await detail.getByRole('searchbox').boundingBox()).width>=150,'Mobile roster search remains readable');assert.equal(await detail.locator('.club-player-button > span:last-child').evaluateAll(elements=>elements.every(el=>el.scrollWidth<=el.clientWidth)),true);await detail.screenshot({path:path.join(artifacts,`team-roster-${theme}-320.png`)});await detail.getByRole('button',{name:'아주 긴 이름을 가진 테스트 선수 이름 전체',exact:true}).click();await modal.waitFor();await modal.getByRole('heading',{name:'아주 긴 이름을 가진 테스트 선수 이름 전체',exact:true}).waitFor();assert.equal(await modal.locator('h3').evaluate(el=>el.scrollWidth<=el.clientWidth),true);await modal.screenshot({path:path.join(artifacts,`player-info-${theme}-320.png`)});await modal.getByRole('button',{name:'닫기',exact:true}).click();await modal.waitFor({state:'hidden'});await detail.getByRole('link',{name:'이전',exact:true}).click();await detail.waitFor({state:'hidden'});await page.getByRole('link',{name:'FC 서울 아주 긴 구단 이름 전체 상세 보기',exact:true}).click();await detail.getByRole('heading',{name:'FC 서울 아주 긴 구단 이름 전체',exact:true}).waitFor();
 },{page:'data',theme,initial:{monitoring:true}});
 await run(browser,'Team details retain failed edits and distinguish unavailable roster from an empty squad',async page=>{
  await ready(page);await dataTab(page,'구단 관리');await ready(page);await page.evaluate(()=>window.qa.fail.push('teamPlayers'));await page.getByRole('link',{name:'FC 서울 상세 보기',exact:true}).click();const detail=page.getByRole('region',{name:'구단 상세',exact:true});assert.equal(await page.getByRole('dialog').count(),0);await detail.getByText('선수단 확인 필요',{exact:true}).waitFor();assert.equal(await detail.getByText('0명',{exact:true}).count(),0);await page.evaluate(()=>window.qa.fail=[]);await detail.getByRole('button',{name:'다시 불러오기',exact:true}).click();await ready(page);await detail.getByRole('button',{name:'테스트 선수 0',exact:true}).click();const modal=page.getByRole('dialog',{name:'선수 정보',exact:true});await modal.waitFor();await modal.getByRole('button',{name:'선수 정보 수정',exact:true}).click();await modal.getByLabel('키 (cm)',{exact:true}).fill('185');assert.equal(await modal.getByLabel('변경 사유',{exact:true}).count(),0);await page.evaluate(()=>window.qa.fail.push('admin_save_team_player'));await modal.getByRole('button',{name:'수정 저장',exact:true}).click();await page.getByRole('alert').filter({hasText:'저장에 실패'}).waitFor();assert.equal(await modal.getByLabel('키 (cm)',{exact:true}).inputValue(),'185');assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
 },{page:'data',initial:{monitoring:true}});
 for(const theme of ['light','dark']){
  await run(browser,`Responsive ${theme} data management and monitoring`,async page=>{
   await ready(page);await page.locator('.system-resources').waitFor();
   for(const name of ['서버 모니터링','동기화 관리','푸시 알림','경기 일정','구단 관리']){
    await dataTab(page,name);await ready(page);
    for(const width of [1440,1024,768,390,320]){
     await page.setViewportSize({width,height:1000});await page.evaluate(()=>document.fonts.ready);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`No ${name} overflow at ${width}px`);
     if(width===1440||width===390)await page.screenshot({path:path.join(artifacts,`data-${name}-${theme}-${width}.png`),fullPage:true});
    }
   }
   assert.equal(await page.evaluate(()=>window.qa.writes.length),0);
  },{page:'data',theme,initial:{monitoring:true}});
  await run(browser,`Responsive ${theme} login validation and password visibility`,async page=>{
   await page.goto(`${base}/preview-qa?qaScreen=login`);await page.getByRole('heading',{name:'KICKON ADMIN',exact:true}).waitFor();
   assert.equal(await page.getByRole('combobox').count(),0,'Login does not ask for an environment');
   for(const width of [1440,1024,768,390,320]){
    await page.setViewportSize({width,height:1000});await page.evaluate(()=>document.fonts.ready);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`No login overflow at ${width}px`);
   }
   await page.getByRole('button',{name:'로그인',exact:true}).click();await page.getByRole('alert').waitFor();assert.equal(await page.getByLabel('이메일',{exact:true}).getAttribute('aria-invalid'),'true');
   await page.getByLabel('비밀번호',{exact:true}).fill('local-qa-password');await page.getByRole('button',{name:'비밀번호 보기',exact:true}).click();assert.equal(await page.getByLabel('비밀번호',{exact:true}).getAttribute('type'),'text');await page.getByRole('button',{name:'비밀번호 숨기기',exact:true}).click();assert.equal(await page.getByLabel('비밀번호',{exact:true}).getAttribute('type'),'password');
  },{theme});
 }
}finally{await browser.close()}
const failed=results.filter(result=>!result.passed);console.log(JSON.stringify({passed:results.length-failed.length,failed:failed.length,artifacts}));if(failed.length)process.exitCode=1;
})().catch(error=>{console.error(error);process.exitCode=1});
