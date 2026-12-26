/**
 * 一道本该早就有的闸门：非法 HTTP 状态码不能把进程打挂。
 *
 * 真实事故（本轮抓到的）：
 *   parseCatalog 里 execFileSync 抛出的 Error 上，`status` 是**子进程退出码**。
 *   外层统一错误处理器写的是 `const status = err.status || 500`，
 *   于是拿到 1，`res.writeHead(1, …)` 抛 ERR_HTTP_INVALID_STATUS_CODE，
 *   **node 进程直接退出**。
 *
 *   触发条件低得可怕：用户上传一份列名对不上的表格即可。那一刻不只是
 *   这一次请求失败，是这台实例上所有人的请求一起断，而且日志里只有一段
 *   与"传错文件"毫无关系的 RangeError。
 *
 * 现在两道防线：
 *   1. parseCatalog 把退出码换成 422，并带出 python 的 stderr
 *   2. json() 对状态码做 100–599 的钳制，上游再错也只影响这一条响应
 *
 * 这个测试只验一个东西：**请求出错之后，服务还活着**。
 * 至于返回 422 还是 200，取决于本机装没装 pandas —— 那是环境，不是契约。
 */
const BASE = (process.env.PETINOS_API || 'http://127.0.0.1:7081').replace(/\/$/, '');

let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); console.log(`OK   ${name}`); pass++; }
  catch (e) { console.log(`FAIL ${name}\n     ${e.message}`); fail++; }
};

const health = async () => {
  try { const r = await fetch(BASE + '/api/health'); return r.status; } catch { return 0; }
};
const post = async (p, body) => {
  try {
    const r = await fetch(BASE + p, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    let j = null; try { j = await r.json(); } catch {}
    return { status: r.status, body: j || {} };
  } catch (e) { return { status: 0, body: { error: String(e.message) } }; }
};

const h0 = await health();
if (h0 !== 200) {
  console.log(`SKIP http-guard（服务不可达 ${BASE}，health=${h0}）`);
  process.exit(77);
}

/* 列名完全对不上的 CSV：pandas 装没装都会让子进程非零退出，
   正好走到那条"把退出码当状态码"的路上。 */
const bogusCsv = Buffer.from('foo,bar\n1,2\n', 'utf8').toString('base64');
const r1 = await post('/api/catalogs/parse', { filename: 'bogus.csv', data: bogusCsv, kind: 'catalog' });
check('解析不了的文件返回合法 HTTP 状态码（不是退出码 1）', () => {
  if (!(r1.status >= 400 && r1.status <= 599)) {
    throw new Error(`HTTP ${r1.status}（0 表示连接被打断 —— 服务可能已经挂了）`);
  }
});
check('错误话术指向真实原因，不是一句 Command failed', () => {
  const msg = String(r1.body.error || '');
  if (!msg) throw new Error('没有 error 字段');
  if (/Command failed/i.test(msg) && msg.length < 40) throw new Error(`话术太模糊：${msg}`);
});

await new Promise(r => setTimeout(r, 300));
const h1 = await health();
check('出错之后服务仍然存活（这是整件事的重点）', () => {
  if (h1 !== 200) throw new Error(`health=${h1}`);
});

/* 换个坏参数再打一次：连续失败不能累积成不可用 */
const r2 = await post('/api/catalogs/parse', { filename: 'x.txt', data: bogusCsv, kind: 'catalog' });
check('非法扩展名返回 400', () => {
  if (r2.status !== 400) throw new Error(`HTTP ${r2.status}`);
});
const r3 = await post('/api/catalogs/parse', { filename: 'x.csv', data: bogusCsv, kind: 'nonsense' });
check('非法 kind 返回 400', () => {
  if (r3.status !== 400) throw new Error(`HTTP ${r3.status}`);
});
const h2 = await health();
check('连续三次失败后服务仍在', () => {
  if (h2 !== 200) throw new Error(`health=${h2}`);
});

/* 正常业务接口不受影响 */
const r4 = await fetch(BASE + '/api/products?limit=1');
check('正常接口照常工作', () => {
  if (r4.status !== 200) throw new Error(`/api/products HTTP ${r4.status}`);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
