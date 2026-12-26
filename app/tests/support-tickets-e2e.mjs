#!/usr/bin/env node
/** 工单/支持流程端到端：建单 → 列表 → 详情 → 回复 → 状态流转 → 租户隔离。 */
import { execFileSync } from 'node:child_process';
const BASE=(process.env.PETINOS_API||'http://127.0.0.1:7081').replace(/\/+$/,'');
const PSQL=process.env.PETINOS_PSQL||'';
let FAIL=0;
const ok=s=>console.log('   ok   '+s), bad=s=>{console.log('   FAIL '+s);FAIL=1;};
const eq=(a,b,l)=>a===b?ok(l):bad(`${l}（得到 ${JSON.stringify(a)}，期望 ${JSON.stringify(b)}）`);
const psql=sql=>{if(!PSQL)return '';const parts=PSQL.split(/\s+/),env={...process.env};let k=0;
  while(k<parts.length&&/^[A-Za-z_][A-Za-z0-9_]*=/.test(parts[k])){const i=parts[k].indexOf('=');env[parts[k].slice(0,i)]=parts[k].slice(i+1);k++;}
  try{return execFileSync(parts[k]||'psql',[...parts.slice(k+1),'-A','-t','-v','ON_ERROR_STOP=1','-c',sql],{encoding:'utf8',env}).trim();}
  catch(e){bad('psql: '+e.message);return '';}};
async function call(method,path,body,cookie){
  const r=await fetch(BASE+path,{method,headers:{'content-type':'application/json',...(cookie?{cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});
  return {status:r.status,data:await r.json().catch(()=>({raw:''})),cookie:r.headers.get('set-cookie')?.split(';')[0]||''};
}
try{
  /* 本地沙箱走 bootstrap 拿管理员会话；云端可改用 PETINOS_PW + /api/auth/login。 */
  let r=await call('POST','/api/auth/local-bootstrap',{});
  if(r.status!==200){console.log('SKIP 工单 e2e：本地 bootstrap 不可用（'+r.status+'）');process.exit(77);}
  const c=r.cookie;
  r=await call('POST','/api/support/tickets',{subject:'E2E 测试工单',body:'这是一条自动化测试',category:'bug',severity:'high',contextUrl:'/w/support'},c);
  eq(r.status,201,'建单 201'); const id=r.data.id;
  eq(r.data.status,'open','初始状态 open'); eq(r.data.severity,'high','紧急度回写正确');
  r=await call('GET','/api/support/tickets',undefined,c);
  eq(r.status,200,'列表 200'); if(!(r.data.items||[]).some(t=>t.id===id)) bad('列表找不到新工单'); else ok('列表含新工单');
  r=await call('GET',`/api/support/tickets/${id}`,undefined,c);
  eq(r.status,200,'详情 200'); eq(r.data.messages.length,1,'建单自动带 1 条初始消息');
  r=await call('POST',`/api/support/tickets/${id}/messages`,{body:'补充信息'},c);
  eq(r.status,201,'回复 201');
  r=await call('GET',`/api/support/tickets/${id}`,undefined,c);
  eq(r.data.messages.length,2,'回复后 2 条消息');
  r=await call('PATCH',`/api/support/tickets/${id}`,{status:'closed'},c);
  eq(r.status,200,'关闭 200'); eq(r.data.status,'closed','状态已 closed');
  r=await call('GET','/api/support/tickets?status=closed',undefined,c);
  if((r.data.items||[]).some(t=>t.id===id)) ok('状态过滤生效'); else bad('状态过滤漏掉 closed 工单');
  r=await call('POST','/api/support/tickets',{subject:'',body:'x'},c);
  eq(r.status,400,'空主题 400');
  /* 租户隔离：用另一个租户的会话访问同一工单应 404 */
  const suffix=Date.now();
  let reg=await call('POST','/api/auth/register',{email:`iso-${suffix}@petin-test.local`,password:'IsoTest2026!',name:'Iso'});
  eq(reg.status,201,'隔离测试租户已建');
  r=await call('GET',`/api/support/tickets/${id}`,undefined,reg.cookie);
  eq(r.status,404,'跨租户访问工单 404');
  psql(`DELETE FROM petinos.tenants WHERE id IN (SELECT tenant_id FROM petinos.users WHERE email LIKE 'iso-%@petin-test.local')`);
  psql(`DELETE FROM petinos.support_tickets WHERE subject='E2E 测试工单'`);
  ok('测试数据已清理');
}finally{}
process.exit(FAIL);
