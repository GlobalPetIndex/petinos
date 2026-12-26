#!/usr/bin/env node
/**
 * 循环防呆纯单测：重复调用判据。
 *
 * 为什么要有这一套：agent-thread.mjs 里"重复三次被短路"那条断言依赖模型
 * 真的重复 —— 实测它经常只查一次，于是那条断言从来没真正跑过分支，
 * 而测试照样全绿。判断"什么算重复"的规则是纯函数，就该用纯单测钉死：
 * 键序不同算同一组、数组顺序不同不算、第 3 次才拦。
 *
 * 运行：node app/tests/agent-guard.mjs
 */
import { agentCallKey, agentDupVerdict } from '../lib/agent-loop-guard.mjs';

let FAIL = 0;
const ok = (s) => console.log('   ok  ' + s);
const bad = (s) => { console.log('   FAIL ' + s); FAIL = 1; };
const eq = (a, b, label) => (a === b ? ok(label) : bad(`${label}（得到 ${JSON.stringify(a)}，期望 ${JSON.stringify(b)}）`));

console.log('== agent-guard：重复调用判据 ==');

/* 1. 参数键序不影响判据 —— JSON.stringify 不排序的话，
   {q,country} 和 {country,q} 会被当成两次不同的调用，防呆直接失效。 */
eq(
  agentCallKey('company_search', { q: 'pet', country: 'DE' }),
  agentCallKey('company_search', { country: 'DE', q: 'pet' }),
  '1 键序不同 → 同一组调用'
);

/* 2. 嵌套对象里的键序也一样 */
eq(
  agentCallKey('x', { a: { p: 1, q: 2 } }),
  agentCallKey('x', { a: { q: 2, p: 1 } }),
  '2 嵌套对象键序不同 → 同一组调用'
);

/* 3. 参数值不同必须区分开：换了关键词是另一件事，不能拦 */
const k1 = agentCallKey('company_search', { q: 'pet' });
const k2 = agentCallKey('company_search', { q: 'dog' });
eq(k1 === k2, false, '3 关键词不同 → 不同调用（不拦）');

/* 4. 工具名不同必须区分：同一个参数给不同工具是不同的事 */
eq(
  agentCallKey('a', { x: 1 }) === agentCallKey('b', { x: 1 }),
  false,
  '4 工具不同 → 不同调用'
);

/* 5. 数组顺序**不**归一：地址列表的先后常常有语义 */
eq(
  agentCallKey('x', { emails: ['a@x.com', 'b@x.com'] }) === agentCallKey('x', { emails: ['b@x.com', 'a@x.com'] }),
  false,
  '5 数组顺序不同 → 不同调用（顺序有语义，不做归一）'
);

/* 6. 空参数与缺参数等价（模型这两个写法都有） */
eq(
  agentCallKey('followup_due', {}) === agentCallKey('followup_due', undefined),
  true,
  '6 空参数 == 未传参数'
);

/* 7. 三次判定：前两次执行，第三次拦 */
const seen = new Map();
const key = agentCallKey('company_search', { q: 'pet' });
const v1 = agentDupVerdict(seen, key);
const v2 = agentDupVerdict(seen, key);
const v3 = agentDupVerdict(seen, key);
const v4 = agentDupVerdict(seen, key);
eq(`${v1.blocked}/${v2.blocked}/${v3.blocked}/${v4.blocked}`, 'false/false/true/true',
   '7 前两次放行、第三次起拦截（允许一次自我纠正，不许无限重试）');
eq(`${v1.times}/${v3.times}`, '1/3', '7b 次数计数正确');

/* 8. 不同参数互不影响：拦住 A 不该把 B 一起拦掉 */
const seen2 = new Map();
const ka = agentCallKey('t', { q: 'a' });
const kb = agentCallKey('t', { q: 'b' });
agentDupVerdict(seen2, ka); agentDupVerdict(seen2, ka); agentDupVerdict(seen2, ka);
eq(agentDupVerdict(seen2, kb).blocked, false, '8 反复调 A 不影响 B 的首次调用');

/* 9. 循环体里出现循环引用时不能炸（参数来自模型，形状不可控） */
const cyc = { a: 1 }; cyc.self = cyc;
let threw = false;
try { agentCallKey('x', cyc); } catch { threw = true; }
eq(threw, false, '9 参数含循环引用也不抛（回退成 x|?）');

console.log(FAIL ? '== 有失败项 ==' : 'AGENT GUARD OK（重复判据确定）');
process.exit(FAIL ? 1 : 0);
