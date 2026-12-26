#!/usr/bin/env node
/**
 * GEO 搜索 grounding 纯函数单测：DDG/Bing HTML 解析 + URL 解析。
 *
 * 为什么只测纯函数不真打网络：ground() 会真的去抓 DuckDuckGo/Bing，
 * 网络结果不可控（限流、地区差异、页面改版），端到端断言会 flaky。
 * 但「从已抓到的 HTML 里解析出有机结果 URL」是确定性纯逻辑，
 * 这里把它钉死，让网络层怎么变都能被这一层兜住。
 *
 * 运行：node app/tests/geo-grounding.mjs
 */
import { parseDdgHtml, parseBingHtml, resolveToken, domainOf } from '../lib/geo-grounding.mjs';

let FAIL = 0;
const ok = (s) => console.log('   ok  ' + s);
const bad = (s) => { console.log('   FAIL ' + s); FAIL = 1; };
const eq = (a, b, label) => (a === b ? ok(label) : bad(`${label}（得到 ${JSON.stringify(a)}，期望 ${JSON.stringify(b)}）`));

console.log('== geo-grounding：DDG/Bing 解析 ==');

/* ── domainOf ── */
eq(domainOf('https://www.royalcanin.com/us'), 'royalcanin.com', '1 www 前缀去掉');
eq(domainOf('https://petfoodindustry.com/x'), 'petfoodindustry.com', '2 无 www 原样');
eq(domainOf('not a url'), '', '3 非法 URL 返回空串');

/* ── resolveToken ── */
eq(resolveToken('https://royalcanin.com'), 'https://royalcanin.com', '4 直连 URL 原样返回');
eq(resolveToken('uddg=https%3A%2F%2Froyalcanin.com'), 'https://royalcanin.com', '5 uddg= 解 URL 编码');
eq(resolveToken('https://duckduckgo.com/l/?uddg=https%3A%2F%2Froyalcanin.com'), 'https://royalcanin.com', '6 内嵌 uddg 参数解出真实 URL');
eq(resolveToken('https://duckduckgo.com/y.js?ad_domain=x'), null, '7 duckduckgo.com 自链 → null（广告/自链）');
eq(resolveToken(''), null, '8 空串 → null');

/* ── parseDdgHtml：直连 result__a 形态 ── */
const ddg1 = '<div class="result__a" href="https://a.com">A</div><div class="result__a" href="https://b.com">B</div>';
eq(JSON.stringify(parseDdgHtml(ddg1)), JSON.stringify(['https://a.com', 'https://b.com']), '9 DDG 直连 href 提取两条');

/* ── parseDdgHtml：uddg= 包裹形态 ── */
const ddg2 = '<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fc.com">C</a>';
eq(JSON.stringify(parseDdgHtml(ddg2)), JSON.stringify(['https://c.com']), '10 DDG uddg 包裹解出真实 URL');

/* ── parseDdgHtml：空 HTML ── */
eq(JSON.stringify(parseDdgHtml('no results here')), JSON.stringify([]), '11 DDG 无结果 → 空数组');

/* ── parseBingHtml ── */
const bing1 = '<li class="b_algo"><h2><a href="https://a.com">A</a></h2></li><li class="b_algo"><h2><a href="https://b.com">B</a></h2></li>';
eq(JSON.stringify(parseBingHtml(bing1)), JSON.stringify(['https://a.com', 'https://b.com']), '12 Bing b_algo 提取两条');
const bing2 = '<li class="b_algo"><h2><a href="https://www.bing.com/ck/a?x=1">self</a></h2></li>';
eq(JSON.stringify(parseBingHtml(bing2)), JSON.stringify([]), '13 Bing 自链/microsoft 过滤掉');

console.log(FAIL ? '== 有失败项 ==' : 'GEO GROUNDING OK（解析确定）');
process.exit(FAIL ? 1 : 0);
