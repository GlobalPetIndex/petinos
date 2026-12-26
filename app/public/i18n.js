/* PetInOS 工作台双语运行时
 * ════════════════════════════════════════════════════════════════════════
 * 为什么是"显示期翻译"而不是把 7889 行 app.js 改成 t('key')：
 *
 *   1. 界面文案是 app.js 里 innerHTML 模板的一部分，改动面覆盖整个文件，
 *      一次性重写的回归风险远大于收益。
 *   2. 服务端也会返回中文（状态名、来源标签、导入摘要）。源码级 key 只能
 *      翻前端自己拼的那部分，服务端返回的照样露中文 —— 显示期翻译天然覆盖。
 *   3. 必须能"切回中文"。显示期翻译把原文记在 WeakMap 里，切回去原样还原；
 *      源码级 key 一旦漏翻就永远缺一块。
 *
 * 三层接管，从硬到软：
 *   1. **精确字典**——导航、表头、按钮、状态、表单标签、占位符。完整文本节点
 *      逐字匹配，零改动、零风险。
 *   2. **模式表**——带插值的整句（`已过期 17 天`、`2026年11月2日 周一`）。
 *      第二列可以是函数，日期/星期这种要查表的替换只有函数写得出来。
 *   3. **分段降级**——`名称 · 阶段 · 空闲天数` 这类拼接句，按「 · 」逐段翻，
 *      且**全有或全无**：一段翻不动就整句保留。宁可留中文，不出病句。
 *
 * 仍然接不住的是"被插值从中间切断的短语"（`已加入 <b>3</b> 个商品` 里
 * 那半句 `个商品` 单独成节点）。这类只能改源码，已逐条登记在案。
 *
 * 三条纪律：
 *   · 登录页不碰。登录页有自己的 login-i18n 与自己的开关，两套抢同一个 DOM
 *     会出现"开关写着中文、页面显示英文"。
 *   · 只改 textNode 与四个属性，绝不碰 input 的 value（那是用户数据）。
 *   · 自己的写入不能触发自己的观察器（否则无限循环），用 busy 标志挡住。
 * ════════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  var DICT = window.PETINOS_I18N_EN || Object.create(null);
  var PAT = window.PETINOS_I18N_PAT || [];
  var STORE_KEY = 'petinos.lang';
  var ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];
  var CJK = /[\u4e00-\u9fff\u3400-\u4dbf]/;

  /* 登录页 / 脚本 / 样式：一律不进。
   *
   * `.mono` 单独说明：它装的是 SKU、单号、金额这类**不该翻译的标识符**，
   * 所以它的**文本**必须跳过。但挂在它上面的 title 往往是一句人话
   * （`1 美元 = 6.6529 人民币 · 汇率日 …`），跳过就白丢一条。
   * 于是文本与属性用两套跳过规则。 */
  var SKIP_TEXT = '#login-screen, script, style, noscript, .mono, [data-i18n-skip]';
  var SKIP_ATTR = '#login-screen, script, style, noscript, [data-i18n-skip]';

  var lang = 'zh';
  var busy = false;
  var textOrig = new WeakMap();   /* textNode -> 原始中文字符串 */
  var attrOrig = new WeakMap();   /* element  -> { attr: 原文 } */

  function readLang() {
    try {
      var v = localStorage.getItem(STORE_KEY);
      if (v === 'en' || v === 'zh') return v;
    } catch (e) { /* 隐私模式 */ }
    return 'zh';
  }

  function writeLang(v) {
    try { localStorage.setItem(STORE_KEY, v); } catch (e) { /* ignore */ }
  }

  /** 只做"精确 + 模式"这一层，不再往下分段。模式表的第二个元素可以是
   *  字符串，也可以是函数 —— 日期、星期这种要查表的替换只有函数写得出来。 */
  function t1(s) {
    if (!s || lang !== 'en' || !CJK.test(s)) return s;
    var hit = DICT[s];
    if (hit) return hit;
    for (var i = 0; i < PAT.length; i++) {
      if (!PAT[i][0].test(s)) continue;
      return s.replace(PAT[i][0], PAT[i][1]);
    }
    return s;
  }

  /** 单串翻译。整句没命中时，退一步按「 · 」分段逐段翻 ——
   *  页面上大量句子是「日期 · 正文」「名称 · 阶段 · 空闲天数」这种拼接形态，
   *  前缀每天都在变，整句永远进不了字典。
   *
   *  但分段是**全有或全无**：只要有一段翻不动，整句就原样留着。
   *  半中半英的句子比整句中文更难读，也会让人以为翻译坏了。
   *  宁可留一句中文，不要出一句病句。 */
  function t(s) {
    if (!s || lang !== 'en' || !CJK.test(s)) return s;
    var one = t1(s);
    if (one !== s) return one;
    if (s.indexOf(' · ') < 0) return s;
    var parts = s.split(' · ');
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var seg = parts[i].trim();
      var got = t1(seg);
      if (CJK.test(seg) && got === seg) return s;   /* 有一段翻不动 → 整句不翻 */
      out.push(got);
    }
    return out.join(' · ');
  }

  function skippedText(el) {
    if (!el || el.nodeType !== 1) return false;
    return !!el.closest(SKIP_TEXT);
  }

  function skippedAttr(el) {
    if (!el || el.nodeType !== 1) return false;
    return !!el.closest(SKIP_ATTR);
  }

  /** 翻译单个文本节点，保留首尾空白（很多表格靠它撑间距）。
   *
   *  这里有两条匹配路径，第二条是补的第一条的漏：
   *  ① 原样（去首尾空白）—— 绝大多数按钮、表头、标签。
   *  ② 把内部空白压成单空格再试 —— app.js 里的长文案写在模板字符串里，
   *     源码里换行，DOM 里就带着 `\n      `。字典键是手写的一句中文，
   *     没有人会去数它中间有几个空格，于是这类文案永远匹配不上：
   *     界面上照旧整段中文，测试报出来的却是"已压平"的形态，两边对不上号。
   *     扫描器报的就是压平后的形态，所以压平后必须再匹配一次。
   */
  function doText(node) {
    var raw = node.nodeValue;
    if (!raw || !CJK.test(raw)) return;
    var el = node.parentElement;
    if (!el || skippedText(el)) return;

    /* 整节点精确命中优先；否则走模式表；再不行按「 · 」分段（见 t()）。 */
    var key = raw.trim();
    if (!key) return;
    var out = t(key);
    if (out === key) {
      /* 换行/缩进压平后再试一次（见上面 ②）。压平只用于**匹配**，
         不改变译文本身。 */
      var flat = key.replace(/\s+/g, ' ');
      if (flat === key) return;
      out = t(flat);
      if (out === flat) return;
    }
    if (!out || out === key) return;

    if (!textOrig.has(node)) textOrig.set(node, raw);
    var lead = (raw.match(/^\s*/) || [''])[0];
    var trail = (raw.match(/\s*$/) || [''])[0];
    /* 已经被换成英文的节点不要再动（防止观察器自激）。 */
    if (raw === lead + out + trail) return;
    node.nodeValue = lead + out + trail;
  }

  function doAttrs(el) {
    if (skippedAttr(el)) return;
    var saved = attrOrig.get(el);
    for (var i = 0; i < ATTRS.length; i++) {
      var a = ATTRS[i];
      var v = el.getAttribute(a);
      if (!v || !CJK.test(v)) continue;
      var out = t(v.trim());
      if (out === v.trim()) {
        /* 与 doText 同理：title 里的长句也常常是换行模板串拼出来的 */
        var flat = v.trim().replace(/\s+/g, ' ');
        if (flat !== v.trim()) out = t(flat);
      }
      if (!out || out === v || out === v.trim()) continue;
      if (!saved) { saved = {}; attrOrig.set(el, saved); }
      if (!(a in saved)) saved[a] = v;
      el.setAttribute(a, out);
    }
  }

  function walk(root) {
    if (!root) return;
    if (root.nodeType === 3) { doText(root); return; }
    if (root.nodeType !== 1) return;
    doAttrs(root);
    var tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var n;
    while ((n = tw.nextNode())) doText(n);
    var all = root.querySelectorAll ? root.querySelectorAll('*') : [];
    for (var i = 0; i < all.length; i++) doAttrs(all[i]);
  }

  function restore() {
    /* 切回中文：只还原我们自己改过的节点。已经被重渲染替换掉的节点
       由 WeakMap 自然回收，不需要清理。 */
    var all = document.querySelectorAll('*');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      var saved = attrOrig.get(el);
      if (saved) {
        for (var a in saved) el.setAttribute(a, saved[a]);
        attrOrig['delete'](el);
      }
    }
    var tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
    var nodes = [];
    var n;
    while ((n = tw.nextNode())) nodes.push(n);
    for (var j = 0; j < nodes.length; j++) {
      var orig = textOrig.get(nodes[j]);
      if (orig != null) {
        nodes[j].nodeValue = orig;
        textOrig['delete'](nodes[j]);
      }
    }
  }

  function paintAll() {
    if (lang !== 'en') return;
    busy = true;
    try {
      walk(document.body);
      if (document.title && CJK.test(document.title)) document.title = t(document.title);
    } finally {
      busy = false;
    }
  }

  var obs = null;
  function startObserver() {
    if (obs) return;
    obs = new MutationObserver(function (records) {
      if (busy || lang !== 'en') return;
      busy = true;
      try {
        for (var i = 0; i < records.length; i++) {
          var r = records[i];
          if (r.type === 'characterData') { doText(r.target); continue; }
          /* 属性也要听：侧栏的环境标签、顶部汇率条的 title 都是 app.js 登录后
             用 setAttribute 补上去的，不是渲染时写进 HTML 的。只听子节点的话
             这些 title 永远不会被翻到。 */
          if (r.type === 'attributes') { doAttrs(r.target); continue; }
          for (var j = 0; j < r.addedNodes.length; j++) walk(r.addedNodes[j]);
        }
      } finally {
        busy = false;
      }
    });
    obs.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      /* 只盯我们真正会改的四个属性。全量 attributes 会让每次 hover、
         每次 class 变化都触发一轮遍历 —— 那个开销不值。 */
      attributeFilter: ATTRS
    });
  }

  function paintSwitch() {
    var box = document.getElementById('lang-switch');
    if (!box) return;
    var btns = box.querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].getAttribute('data-set-lang') === lang;
      btns[i].classList.toggle('on', on);
      btns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  function setLang(next) {
    if (next !== 'en' && next !== 'zh') return;
    if (next === lang) { paintSwitch(); return; }
    lang = next;
    writeLang(next);
    document.documentElement.setAttribute('lang', next === 'en' ? 'en' : 'zh-CN');
    document.documentElement.setAttribute('data-lang', next);
    try { window.dispatchEvent(new CustomEvent('petinos:lang', { detail: { lang: next } })); } catch (e) {}
    if (next === 'zh') restore();
    else paintAll();
    paintSwitch();
  }

  function bindSwitch() {
    var box = document.getElementById('lang-switch');
    if (!box || box.dataset.bound === '1') return;
    box.dataset.bound = '1';
    box.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-set-lang]');
      if (!b) return;
      setLang(b.getAttribute('data-set-lang'));
    });
  }

  function boot() {
    lang = readLang();
    document.documentElement.setAttribute('lang', lang === 'en' ? 'en' : 'zh-CN');
    document.documentElement.setAttribute('data-lang', lang);
    bindSwitch();
    paintSwitch();
    if (lang === 'en') {
      paintAll();
      /* 工作台首屏是登录后才渲染的，DOMContentLoaded 时还看不到内容，
         这里再补两拍：一次 rAF（首帧后），一次 load（资源就绪后）。 */
      requestAnimationFrame(paintAll);
      window.addEventListener('load', paintAll);
    }
    startObserver();
  }

  window.PetInOSI18n = {
    t: t,
    walk: walk,
    setLang: setLang,
    getLang: function () { return lang; },
    dictSize: function () { return Object.keys(DICT).length; },
    boot: boot
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
