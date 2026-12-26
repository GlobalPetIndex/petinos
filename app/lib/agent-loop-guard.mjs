/* 多步循环的防呆：同一组调用不许无意义地重复。
 *
 * 为什么单独成一个模块：这段逻辑只有"模型真的重复了"才会走到，而模型听不听话
 * 是随机的 —— 写在 server.mjs 里就只能靠"这一轮它正好重复了"来验，
 * 十次跑不到一次，等于没测。抽出来之后 tests/agent-guard.mjs 可以确定性地
 * 断言"第 3 次必被拦"，不依赖模型。
 *
 * 为什么判据是"完全相同的工具名 + 参数"而不是别的：
 *   多步循环里最常见的一种空转就是模型忘了自己查过，把同一组参数再发一遍。
 *   返回一定一模一样，它却据此认为"还没查到"，于是再发第四遍 —— 12 步预算
 *   能全烧在这上面。参数不同就不能拦：那可能是换了关键词、或者查另一家。
 */

/** 参数做键序归一后再序列化：{a:1,b:2} 与 {b:2,a:1} 是同一组调用。
 *  数组顺序**不**归一 —— 数组顺序通常有语义（比如地址列表的先后）。 */
export function agentCallKey(name, args) {
  const norm = (v) => {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(norm);
    return Object.keys(v).sort().reduce((o, k) => { o[k] = norm(v[k]); return o; }, {});
  };
  try { return String(name) + '|' + JSON.stringify(norm(args || {})); } catch { return String(name) + '|?'; }
}

/** 记一次调用，返回这次该不该真正执行。
 *
 * 允许重复一次：模型有时会因为上下文压缩丢掉了前面的结果，重查一次是合理的
 * 自我纠正。第三次开始就是空转 —— 返回不会变，再执行只是鼓励它继续重试。
 */
export function agentDupVerdict(seen, key, limit = 2) {
  const times = (seen.get(key) || 0) + 1;
  seen.set(key, times);
  return { times, blocked: times > limit };
}
