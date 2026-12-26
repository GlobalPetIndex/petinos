/**
 * 找到 playwright-core 并 launch 一个 chromium —— 扫描脚本和回归套件共用。
 *
 * 为什么单独抽出来：地址写死过一次（`22.22.2-6` 这个带 hash 的目录名），
 * node 一升级目录名就变，脚本直接 `MODULE_NOT_FOUND`。更糟的是这类失败
 * 长得像"环境没配好"，于是有人把扫描从回归里摘掉 —— 摘掉之后就再也没人
 * 知道英文界面还有多少中文。
 *
 * 现在按可能性依次找，找不到**抛带 code 的错**，调用方据此把套件判成
 * SKIP(77) 而不是 FAIL：前提不满足和真出问题是两件事，不能混报。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const require = createRequire(import.meta.url);

function candidates() {
  const out = [];
  if (process.env.PETINOS_PW_CORE) out.push(process.env.PETINOS_PW_CORE);

  const home = process.env.HOME || '';
  const bin = path.join(home, '.workbuddy', 'binaries', 'node', 'versions');
  try {
    for (const v of fs.readdirSync(bin)) {
      out.push(
        path.join(bin, v, 'lib', 'node_modules', '@playwright', 'cli', 'node_modules', 'playwright-core', 'index.js')
      );
      out.push(path.join(bin, v, 'lib', 'node_modules', 'playwright-core', 'index.js'));
    }
  } catch {
    /* 没有这个目录就跳过，不是错误 */
  }

  /* 全局 npm root 里装了 playwright 的情况 */
  try {
    const root = execFileSync('npm', ['root', '-g'], { encoding: 'utf8', timeout: 5000 }).trim();
    if (root) {
      out.push(path.join(root, '@playwright', 'cli', 'node_modules', 'playwright-core', 'index.js'));
      out.push(path.join(root, 'playwright-core', 'index.js'));
      out.push(path.join(root, 'playwright', 'index.js'));
    }
  } catch {
    /* npm 不可用也不致命 */
  }

  return out;
}

export function loadChromium() {
  /* 1. 项目里 / 全局解析得到的包，最省事 */
  for (const name of ['playwright-core', 'playwright']) {
    try {
      const mod = require(name);
      if (mod && mod.chromium) return mod.chromium;
    } catch {
      /* 继续找 */
    }
  }

  /* 2. 已知安装位置的绝对路径 */
  for (const f of candidates()) {
    if (!fs.existsSync(f)) continue;
    try {
      const mod = require(f);
      if (mod && mod.chromium) return mod.chromium;
    } catch {
      /* 坏的候选继续往下试，别在第一处就放弃 */
    }
  }

  const err = new Error(
    '找不到可用的 chromium 驱动（playwright-core）。设置 PETINOS_PW_CORE=/abs/path/to/playwright-core/index.js 后重试'
  );
  err.code = 'PW_MISSING';
  throw err;
}

/** 起一个 headless chromium。失败时同样带 code，方便上层分 SKIP 与 FAIL。 */
export async function launch() {
  const chromium = loadChromium();
  try {
    return await chromium.launch({ headless: true });
  } catch (e) {
    const err = new Error(`chromium 起不来：${e.message}`);
    err.code = 'PW_LAUNCH_FAILED';
    throw err;
  }
}
