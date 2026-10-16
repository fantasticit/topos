/**
 * HTML → Markdown，**在 worker 线程里转、配硬超时**，主线程（sidecar 的事件循环）不被卡住。
 *
 * 转换本体与两道深度检查在 `convert-core.ts`。这里先在主线程做那道便宜的线性扫描（超限直接
 * 不起线程），再起一个 worker 加载 `convert-core` 跑转换；超时就终止线程，交回一句固定的话。
 * 每次抓取起一个线程：启动开销是几十毫秒，比起一个被恶意页面卡死几十秒的进程不值一提。
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

import { htmlDepth, MAX_HTML_DEPTH, UNCONVERTIBLE_HTML } from './convert-core.js';

export { htmlDepth, MAX_HTML_DEPTH, UNCONVERTIBLE_HTML } from './convert-core.js';

export const CONVERT_TIMEOUT_MS = 10_000;
export const CONVERT_TIMEOUT_HTML = '[HTML 内容已省略：转换超时]';

/**
 * worker 要加载的模块地址。产物里是 `convert-core.js`；用例跑的是源码，同目录只有
 * `convert-core.ts`，由 Node 原生剥类型加载。
 */
function coreModuleUrl(): string {
  const compiled = new URL('./convert-core.js', import.meta.url);
  return existsSync(fileURLToPath(compiled))
    ? compiled.href
    : new URL('./convert-core.ts', import.meta.url).href;
}

/**
 * worker 的全部代码：加载转换模块，转一次，把结果发回来。
 *
 * 用 `process.getBuiltinModule` 而不是 `require`：eval 线程的模块类型跟着父进程走，sidecar 是
 * ES 模块，那里没有 `require`（用例跑在 CommonJS 里，看不出这一点，实测过）。
 */
const WORKER_SOURCE = `
const { parentPort, workerData } = process.getBuiltinModule('node:worker_threads');
import(workerData.url)
  .then((core) => {
    try {
      parentPort.postMessage({ ok: true, text: core.convertHtml(workerData.html) });
    } catch (error) {
      parentPort.postMessage({ ok: false, error: String(error) });
    }
  })
  .catch((error) => parentPort.postMessage({ ok: false, error: String(error) }));
`;

interface WorkerReply {
  readonly ok: boolean;
  readonly text?: string;
}

export interface ConvertOptions {
  readonly timeoutMs?: number | undefined;
}

/** HTML 转 Markdown。嵌套过深、转换出错交回 `UNCONVERTIBLE_HTML`，超时交回 `CONVERT_TIMEOUT_HTML`。 */
export async function htmlToMarkdown(html: string, options: ConvertOptions = {}): Promise<string> {
  if (htmlDepth(html) > MAX_HTML_DEPTH) {
    return UNCONVERTIBLE_HTML;
  }
  const worker = new Worker(WORKER_SOURCE, {
    eval: true,
    workerData: { url: coreModuleUrl(), html },
  });
  return new Promise<string>((resolve) => {
    const timer = setTimeout(() => {
      void worker.terminate();
      resolve(CONVERT_TIMEOUT_HTML);
    }, options.timeoutMs ?? CONVERT_TIMEOUT_MS);
    const settle = (text: string): void => {
      clearTimeout(timer);
      void worker.terminate();
      resolve(text);
    };
    worker.once('message', (reply: WorkerReply) =>
      settle(reply.ok && typeof reply.text === 'string' ? reply.text : UNCONVERTIBLE_HTML),
    );
    worker.once('error', () => settle(UNCONVERTIBLE_HTML));
  });
}
