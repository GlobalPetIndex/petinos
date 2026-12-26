#!/usr/bin/env node
/**
 * 生成 app/lib/geo-cn-divisions.mjs —— 中国省级 + 地级行政区名录。
 *
 * 为什么要有这个脚本，而不是手写一份常量：
 *   ① 名录会变（撤县设市、地区改市），手写的常量没人知道是哪年的；
 *   ② 手打 342 个市名必然有错字，而错字在"按地址判国家"里是**静默漏判**，
 *      看不出来。所以名录必须是抓来的、带来源与条数的。
 *
 * 数据源：modood/Administrative-divisions-of-China（GB/T 2260 口径的整理版）
 *   走 jsDelivr 的 gcore 镜像 —— raw.githubusercontent.com 在本机出口被拦，
 *   cdn.jsdelivr.net 也连不上，gcore/fastly 镜像可用（实测 2026-11-01）。
 *
 * 用法：node app/bin/gen-geo-divisions.mjs
 * 只在需要刷新名录时手动跑；产物要一起提交，运行时**不联网**。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, '..', 'lib', 'geo-cn-divisions.mjs');

const MIRRORS = [
  'https://gcore.jsdelivr.net/gh/modood/Administrative-divisions-of-China@master/dist',
  'https://fastly.jsdelivr.net/gh/modood/Administrative-divisions-of-China@master/dist',
];

async function grab(file) {
  const errs = [];
  for (const base of MIRRORS) {
    try {
      const r = await fetch(`${base}/${file}`, { signal: AbortSignal.timeout(15000) });
      if (!r.ok) { errs.push(`${base} HTTP ${r.status}`); continue; }
      return await r.json();
    } catch (e) { errs.push(`${base} ${e.message}`); }
  }
  throw new Error(`拉不到 ${file}：${errs.join('; ')}`);
}

/* 自治区的族名前缀。顺序重要：「维吾尔」要在「回族」之前判，否则
   新疆维吾尔自治区会被切出一个「新疆维吾尔」之外的怪结果。 */
/* 族名有两种写法（「朝鲜」/「朝鲜族」），混着写会漏。
   延边朝鲜族自治州：剥掉「自治州」剩「延边朝鲜族」，列表里只有「朝鲜」时不匹配，
   短名就变成「延边朝鲜族」，地址里写「延边」反而匹配不上。
   统一补上「族」后缀，并按长度降序匹配（长的先试，避免「蒙古」抢走「蒙古族」）。 */
const ETHNIC = [...new Set(['维吾尔', '壮族', '回族', '蒙古', '藏族', '土家', '苗族', '侗族', '布依', '朝鲜',
  '哈尼', '傣族', '傈僳', '景颇', '拉祜', '彝族', '白族', '羌族', '哈萨克', '柯尔克孜']
  .flatMap(e => [e, e.endsWith('族') ? e : e + '族']))].sort((a, b) => b.length - a.length);

function shortProvince(name) {
  let s = name;
  s = s.replace(/(省|市)$/, '');
  const m = s.match(/^(.+?)(自治区|特别行政区)$/);
  if (m) {
    s = m[1];
    for (const e of ETHNIC) {
      /* 剥完必须还剩 >=2 个字，否则不剥。
         内蒙古自治区：去掉「自治区」剩「内蒙古」，再剥「蒙古」就只剩「内」——
         一个单字会在任何地址里误命中。广西壮族(4-2=2) 新疆维吾尔(5-3=2) 都正常。 */
      if (s.endsWith(e) && s.length - e.length >= 2) { s = s.slice(0, -e.length); break; }
    }
  }
  return s;
}

function shortCity(name) {
  /* 自治州必须先单独处理。原先写成「先剥 市/地区/盟，再剥 …自治州|州」，
     结果 常州市 → 常州 → 常（第二个正则把裸的「州」也吃了）。
     常州变「常」之后到处误命中，而误命中比漏判更难发现 —— 所以这里顺序反过来。 */
  if (/自治州$/.test(name)) {
    let s = name.replace(/自治州$/, '');
    for (const e of ETHNIC) {
      /* 剥完必须还剩 >=2 个字，否则不剥。
         内蒙古自治区：去掉「自治区」剩「内蒙古」，再剥「蒙古」就只剩「内」——
         一个单字会在任何地址里误命中。广西壮族(4-2=2) 新疆维吾尔(5-3=2) 都正常。 */
      if (s.endsWith(e) && s.length - e.length >= 2) { s = s.slice(0, -e.length); break; }
    }
    return s.trim();
  }
  return name.replace(/(市|地区|盟|林区|州)$/, '');
}

/* 占位条目：直辖市在"地级"这一层没有真实地级市，源数据用「市辖区」占位。
   这些必须丢掉 —— 留着会让「市辖区」这三个字变成匹配词，任何地址里出现
   「市辖区」都会被判成中国。 */
const PLACEHOLDER = new Set(['市辖区', '县', '省直辖县级行政区划', '自治区直辖县级行政区划', '自治区直辖县']);

const [provRaw, cityRaw] = await Promise.all([grab('provinces.json'), grab('cities.json')]);

const provinces = provRaw.map(p => ({ code: String(p.code), name: p.name, short: shortProvince(p.name) }));

/* 港澳台不在 GB/T 2260 的省级列表里（该库只收了 31 个），单独补。
   显式标 iso 为 TW / HK / MO：数据库里 country_code 是 ISO-3166 字段，
   填成 CN 会让"中国台湾的客户"和"中国大陆的客户"在统计上无法区分。
   展示层按"中国台湾/中国香港/中国澳门"，那是 UI 的事，不是这个字段的事。 */
const EXTRA = [
  { code: '71', name: '台湾省', short: '台湾', iso: 'TW' },
  { code: '81', name: '香港特别行政区', short: '香港', iso: 'HK' },
  { code: '82', name: '澳门特别行政区', short: '澳门', iso: 'MO' },
];

const cities = cityRaw
  .filter(c => !PLACEHOLDER.has(c.name))
  .map(c => ({ code: String(c.code), name: c.name, short: shortCity(c.name), provinceCode: String(c.provinceCode) }));

// 自检：不允许出现空短名，也不允许短名长度小于 2（单字会到处误命中）
const badShort = [...provinces, ...cities].filter(x => !x.short || x.short.length < 2);
if (badShort.length) {
  console.error('短名异常：', badShort.slice(0, 10));
  process.exit(1);
}

const stamp = new Date().toISOString().slice(0, 10);
const body = `/* 自动生成，勿手改 —— 由 app/bin/gen-geo-divisions.mjs 产出。
 *
 * 来源：modood/Administrative-divisions-of-China（GB/T 2260 整理版，master 分支）
 *       经 jsDelivr gcore 镜像抓取
 * 抓取日：${stamp}
 * 条数：省级 ${provinces.length} + 港澳台 ${EXTRA.length}，地级 ${cities.length}（已剔除 ${cityRaw.length - cities.length} 条占位）
 *
 * 只做"这是中国的地方"这一个判断用：省市名命中即说明地址在中国境内。
 * 不做行政区划代码校验，也不当邮编/经纬度用。
 */

export const SOURCE = {
  url: 'https://github.com/modood/Administrative-divisions-of-China',
  fetched_at: '${stamp}',
  province_count: ${provinces.length},
  city_count: ${cities.length},
};

export const CN_PROVINCES = ${JSON.stringify(provinces, null, 0).replace(/\},\{/g, '},\n  {')};

/* 港澳台单独列出（见生成器注释）：iso 是 ISO-3166，不是 GB 代码。 */
export const CN_SAR = ${JSON.stringify(EXTRA, null, 0).replace(/\},\{/g, '},\n  {')};

export const CN_CITIES = ${JSON.stringify(cities, null, 0).replace(/\},\{/g, '},\n  {')};
`;

await fs.writeFile(OUT, body, 'utf8');
console.log(`wrote ${OUT}`);
console.log(`provinces=${provinces.length} +sar=${EXTRA.length} cities=${cities.length} (dropped ${cityRaw.length - cities.length} placeholders)`);
