/* 单证商品图内联：单测。
 *
 * 为什么要有这个文件：这条链路的每一种失败都是"静默"的 ——
 *   · Chrome 打印不等远程图 → PDF 上空白、不报错
 *   · 死 URL 交给模板 → 页面上什么也看不见（alt="" 会让 Chrome 直接折叠，
 *     所以"截图看着干净"根本不能证明死链被挡住了）
 *   · 图片过大/类型不对 → 同样只是"没图"
 * 所以不能靠看截图判断对错，只能断言 data 上的字段状态。
 *
 * 全部用进程内的本地 HTTP 服务，不打公网：
 *   第一版拿 https://example.com/ 当"非图片"样本，实测三次里有一次回的是
 *   `The operation was aborted due to timeout` 而不是 `不是图片（text/html）`，
 *   断言直接飘。单测不该有这种抖动。
 *
 * 跑法：node app/tests/doc-photos.mjs
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import { hydrateLinePhotos, resetPhotoCache, photoStats } from '../docs/doc-photos.mjs';

let pass = 0, fail = 0;
const cases = [];
const test = (name, fn) => cases.push([name, fn]);

/* —— 本地图片服务：只提供断言需要的那几种响应 ——————————————— */
const JPEG = fs.readFileSync(new URL('../public/login-art/pet-01.jpg', import.meta.url));
const BIG = Buffer.alloc(700 * 1024, 0x41);            // 超过单张 600KB 上限
const server = http.createServer((req, res) => {
  if (req.url === '/ok.jpg') { res.writeHead(200, { 'Content-Type': 'image/jpeg' }); return res.end(JPEG); }
  if (req.url === '/page') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<h1>hi</h1>'); }
  if (req.url === '/big.jpg') { res.writeHead(200, { 'Content-Type': 'image/jpeg' }); return res.end(BIG); }
  if (req.url === '/dead') { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('nope'); }
  res.writeHead(500); res.end('boom');
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const ORIGIN = `http://127.0.0.1:${server.address().port}`;
const DEAD = `${ORIGIN}/dead`;
const LOCAL_OK = '/login-art/pet-01.jpg';
const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

test('data URI 原样保留，不去取', async () => {
  const d = { lines: [{ description: 'a', photo: PNG_1PX }] };
  const r = await hydrateLinePhotos(d);
  assert.equal(r.filled, 1);
  assert.equal(d.lines[0].photo, PNG_1PX);
});

test('http 真图内联成 data URI', async () => {
  resetPhotoCache();
  const d = { lines: [{ image_url: `${ORIGIN}/ok.jpg` }] };
  const r = await hydrateLinePhotos(d);
  assert.equal(r.filled, 1);
  assert.match(d.lines[0].photo, /^data:image\/jpeg;base64,/);
});

test('public 下的本地图内联成 data URI', async () => {
  resetPhotoCache();
  const d = { lines: [{ image_url: LOCAL_OK }] };
  const r = await hydrateLinePhotos(d);
  assert.equal(r.filled, 1);
  assert.match(d.lines[0].photo, /^data:image\/jpeg;base64,/);
  assert.ok(d.lines[0].photo.length > 10000, '本地图应完整内联');
});

test('死链：photo / image / image_url 三个字段必须一起清空', async () => {
  resetPhotoCache();
  /* 三个字段同时给同一个死链：只要有一个没清，模板的回落顺序
     （photo || image || image_url）就会把死 URL 又捞回去。 */
  const d = { lines: [{ description: 'a', photo: DEAD, image: DEAD, image_url: DEAD }] };
  const r = await hydrateLinePhotos(d);
  const l = d.lines[0];
  assert.equal(r.filled, 0);
  assert.equal(r.blanked, 1, '应计入"回落空框"1 行');
  assert.equal(l.photo, '', 'photo 必须清空');
  assert.equal(l.image, '', 'image 必须清空');
  assert.equal(l.image_url, '', 'image_url 必须清空');
  assert.match(r.notes[0], /HTTP 404/);
});

test('负缓存：第二次不再打网络，直接报"此前失败"', async () => {
  resetPhotoCache();
  await hydrateLinePhotos({ lines: [{ photo: DEAD }] });
  assert.equal(photoStats.fetches, 1, '第一遍应真的去取一次');
  const r = await hydrateLinePhotos({ lines: [{ photo: DEAD }] });
  assert.match(r.notes[0] || '', /此前取图失败/);
  assert.equal(photoStats.fetches, 1, '第二遍必须走负缓存，不能再打一次网络');
});

test('越界路径必须被挡（src 是库里的自由文本）', async () => {
  resetPhotoCache();
  /* 必须指向 public 外面**确实存在**的文件。第一版用的是 /../../../../etc/passwd，
     那个路径解析出来本来就不存在，于是"守卫删掉"和"守卫在"都报 ENOENT，
     断言两种情况下都通过 —— 等于没测。这里用 ../server.mjs（真实存在），
     守卫在 ⇒ 路径越界；守卫掉 ⇒ 能读到文件、只在扩展名检查时才报错。 */
  const d = { lines: [{ photo: '/../server.mjs' }] };
  const r = await hydrateLinePhotos(d);
  assert.equal(r.filled, 0);
  assert.equal(d.lines[0].photo, '');
  assert.match(r.notes[0] || '', /路径越界/, '应被守卫拦下，而不是靠"文件不存在"或"扩展名不对"兜住');
});

test('非图片 content-type 不算图', async () => {
  resetPhotoCache();
  const d = { lines: [{ photo: `${ORIGIN}/page` }] };
  const r = await hydrateLinePhotos(d);
  assert.equal(r.filled, 0, 'HTML 页面不能被当成图片塞进 PDF');
  assert.match(r.notes[0] || '', /不是图片/);
});

test('超过单张上限的图不塞进单证', async () => {
  resetPhotoCache();
  const d = { lines: [{ photo: `${ORIGIN}/big.jpg` }] };
  const r = await hydrateLinePhotos(d);
  assert.equal(r.filled, 0);
  assert.match(r.notes[0] || '', /图片过大/);
});

test('没有图的行不产生请求，也不计 blanked', async () => {
  resetPhotoCache();
  const d = { lines: [{ description: 'a' }, { description: 'b', photo: '   ' }] };
  const r = await hydrateLinePhotos(d);
  assert.deepEqual([r.filled, r.blanked, r.notes.length], [0, 0, 0]);
  assert.equal(photoStats.fetches, 0);
});

test('无 lines 时把 data 自己当唯一一行', async () => {
  resetPhotoCache();
  const d = { description: 'single', photo: PNG_1PX };
  const r = await hydrateLinePhotos(d);
  assert.equal(r.filled, 1);
  assert.equal(d.photo, PNG_1PX);
});

test('多行共用同一张图只取一次', async () => {
  resetPhotoCache();
  const d = { lines: Array.from({ length: 6 }, (_, i) => ({ description: `r${i}`, photo: `${ORIGIN}/ok.jpg` })) };
  const r = await hydrateLinePhotos(d);
  assert.equal(r.filled, 6);
  assert.equal(photoStats.fetches, 1, '6 行同一个 src 只该取一次');
});

try {
  for (const [name, fn] of cases) {
    try { await fn(); console.log('OK   %s', name); pass++; }
    catch (e) { console.log('FAIL %s\n     %s', name, e.message); fail++; }
  }
} finally {
  server.close();
}
console.log('\n%d passed, %d failed', pass, fail);
process.exit(fail ? 1 : 0);
