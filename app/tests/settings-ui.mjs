/**
 * 设置页（含公司抬头卡）的渲染冒烟。
 *
 * 这张卡是在一个模板字符串里又套了一个立即执行函数、函数里再套模板字符串 ——
 * 语法检查能过，但真跑起来拼错一个反引号就是整页白屏，而白屏在
 * DOM stub 之外的浏览器里只能靠肉眼发现。这里把 showSettings 真跑一遍，
 * 断言抬头卡的关键字段都在。
 *
 * 顺便钉住一条产品约束：抬头缺项必须**逐条点名**。
 * 只写"资料未完善"等于没说 —— 缺地址和缺 SWIFT 的后果完全不同。
 */
import vm from 'node:vm';
import fs from 'node:fs';
const BASE='http://127.0.0.1:7081';
/* 路径按测试文件自己定位：从仓库根跑和从 app/ 跑都要能读到同一份 app.js */
const SRC = fs.readFileSync(new URL('../public/app.js', import.meta.url),'utf8') + '\nglobalThis.__S=S;\n';
const madeEls=new Map();
function mkEl(sel=''){const el={__sel:sel,innerHTML:'',textContent:'',value:'',dataset:{},style:{},hidden:false,
 classList:{add(){},remove(){},toggle(){},contains:()=>false},addEventListener(){},removeEventListener(){},
 appendChild(){},remove(){},focus(){},blur(){},setAttribute(){},getAttribute:()=>null,
 querySelector:s=>mkEl(s),querySelectorAll:()=>[],getBoundingClientRect:()=>({width:0,height:0,top:0,left:0}),closest:()=>null,scrollIntoView(){}};
 if(sel)madeEls.set(sel,el);return el;}
const viewEl=mkEl('#view');
const document={querySelector:s=>s==='#view'?viewEl:(madeEls.get(s)||mkEl(s)),getElementById:id=>id==='view'?viewEl:(madeEls.get('#'+id)||mkEl('#'+id)),querySelectorAll:()=>[],createElement:()=>mkEl(),addEventListener(){},removeEventListener(){},body:mkEl('body'),documentElement:mkEl('html')};
const storage={getItem:()=>null,setItem(){},removeItem(){}};
const ctx={document,console,window:null,navigator:{userAgent:'node',language:'zh-CN'},
 location:{href:BASE+'/',hostname:'127.0.0.1',pathname:'/',search:'',hash:''},
 localStorage:storage,sessionStorage:storage,setInterval:()=>({unref(){}}),setTimeout:f=>{try{f()}catch{}return{unref(){}}},
 clearInterval(){},clearTimeout(){},requestAnimationFrame:f=>{try{f(0)}catch{}return 0},
 EventSource:class{constructor(){}close(){}addEventListener(){}},alert(){},confirm:()=>false,prompt:()=>null,
 URL,URLSearchParams,Intl,Date,Math,JSON,Number,String,Boolean,Array,Object,Set,Map,RegExp,Error,Promise,
 isNaN,parseInt,parseFloat,encodeURIComponent,decodeURIComponent,AbortController,
 fetch:(p,o)=>{o=o||{};o.headers={...(o.headers||{}),'X-PetInOS-Role':'admin'};return fetch(String(p).startsWith('http')?p:BASE+String(p),o);}};
ctx.window=ctx;ctx.globalThis=ctx;
const sb=vm.createContext(ctx);
let boot=null; try{vm.runInContext(SRC,sb,{filename:'app.js'})}catch(e){boot=e}
console.log('boot:',boot?boot.message:'ok');
try{ await sb.showSettings(); }catch(e){ console.log('FAIL showSettings 抛错:',e.message); process.exit(1); }
const h=viewEl.innerHTML;
let pass=0, fail=0;
const check=(name,fn)=>{try{fn();console.log(`OK   ${name}`);pass++}catch(e){console.log(`FAIL ${name}\n     ${e.message}`);fail++}};
const need=(...subs)=>{for(const s of subs) if(!h.includes(s)) throw new Error(`HTML 里没有「${s}」`)};

check('设置页整体渲染出来（不是白屏）', ()=>{ if(h.length<2000) throw new Error(`只有 ${h.length} 字符`); });
check('抬头卡出现在页面上', ()=>need('公司抬头（出口商主体）'));
check('出口商主体三个字段齐全', ()=>need('id="lh-legal-name"','id="lh-tax-id"','id="lh-customs-code"'));
check('地址拆分到城市/省/邮编/国家码', ()=>need('id="lh-address"','id="lh-city"','id="lh-province"','id="lh-postcode"','id="lh-country"','id="lh-country-code"'));
check('联系方式三项齐全', ()=>need('id="lh-phone"','id="lh-email"','id="lh-website"'));
check('银行块五项齐全', ()=>need('id="lh-bank-account-name"','id="lh-bank-name"','id="lh-bank-account"','id="lh-bank-swift"','id="lh-bank-address"'));
check('签章与页脚齐全', ()=>need('id="lh-signatory"','id="lh-note"'));
check('有保存抬头与 PI 预览两个动作', ()=>need('data-action="settings-save"','data-action="lh-preview"'));
check('抬头缺项逐条点名，不是一句"资料未完善"', ()=>{
  const t=(sb.__S.settings||{}).tenant||{};
  const miss=t.letterheadReady||[];
  if(!Array.isArray(miss)) throw new Error('letterheadReady 不是数组');
  if(!miss.length) return;
  for(const m of miss){ if(!h.includes(m.label)) throw new Error(`缺项「${m.label}」没印在页面上`); }
});
check('抬头字段名与后端返回体对得上（表单能预填）', ()=>{
  const lh=((sb.__S.settings||{}).tenant||{}).letterhead||{};
  const keys=['legal_name','address','city','bank_name','bank_swift','signatory','letterhead_note'];
  /* 有值时必须出现在对应输入框的 value 里，否则"改一处丢一处" */
  for(const k of keys){ if(lh[k] && !h.includes(String(lh[k]))) throw new Error(`${k} 有值但没预填进表单`); }
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail?1:0);
