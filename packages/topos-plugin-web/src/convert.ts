/**
 * HTML → Markdown，**在 worker 线程里转、配硬超时**，主线程（sidecar 的事件循环）不被卡住。
 *
 * 转换本体与两道深度检查在 `convert-core.ts`。这里管资源：
 *
 *  - **先截断**：送转换前把 HTML 截到 `MAX_CONVERT_CHARS`（约 1 MB）并标 `truncated`。一个合法的
 *    大页面拿到的是前一段正文，而不是「转换超时」；
 *  - **先做便宜的初筛**（`htmlDepth`），超限直接不起线程；
 *  - **同时最多 `MAX_CONCURRENT_CONVERSIONS` 个转换线程**（进程内信号量），多出来的排队；
 *  - 每个线程限堆（`resourceLimits.maxOldGenerationSizeMb`）、配硬超时，超时或取消即终止线程。
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker, type WorkerOptions } from 'node:worker_threads';

import { htmlDepth, MAX_HTML_DEPTH, UNCONVERTIBLE_HTML } from './convert-core.js';

export { htmlDepth, MAX_HTML_DEPTH, UNCONVERTIBLE_HTML } from './convert-core.js';

export const CONVERT_TIMEOUT_MS = 10_000;
export const CONVERT_TIMEOUT_HTML = '[HTML 内容已省略：转换超时]';
/** 送转换的 HTML 上限（字符）。抓取上限是 5 MB 字节，转换只取前 1 MB 左右。 */
export const MAX_CONVERT_CHARS = 1024 * 1024;
export const MAX_CONCURRENT_CONVERSIONS = 2;
/**
 * 转换线程的老生代堆上限。1 MB 的 HTML 经 domino 建树、turndown 拼串，实测峰值在几十 MB 量级；
 * 256 MB 留足余量，又能让一个异常输入在耗尽 sidecar 内存之前被 V8 以 OOM 终止在线程里。
 * 取值依据：Node `worker_threads` 文档的 `resourceLimits.maxOldGenerationSizeMb`。
 */
export const WORKER_HEAP_MB = 256;

/**
 * worker 要加载的模块地址。产物里是 `convert-core.js`；用例跑的是源码，同目录只有
 * `convert-core.ts`，由 Node 原生剥类型加载（开发环境需 Node ≥ 22.18，见包内 README）。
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
 * 只用动态 `import()`：eval 线程的模块类型跟着父进程的启动参数走，CommonJS 与 ES 模块下
 * 都认动态 `import()`，而 `require` 只在前者里有。
 */
const WORKER_SOURCE = `
import('node:worker_threads').then(({ parentPort, workerData }) =>
  import(workerData.url)
    .then((core) => {
      try {
        parentPort.postMessage({ ok: true, text: core.convertHtml(workerData.html) });
      } catch (error) {
        parentPort.postMessage({ ok: false, error: String(error) });
      }
    })
    .catch((error) => parentPort.postMessage({ ok: false, error: String(error) })),
);
`;

interface WorkerReply {
  readonly ok: boolean;
  readonly text?: string;
}

export type WorkerFactory = (source: string, options: WorkerOptions) => Worker;

export interface ConvertOptions {
  readonly timeoutMs?: number | undefined;
  /** 取消即终止线程（或撤出排队），返回的 Promise 以取消原因拒绝。 */
  readonly signal?: AbortSignal | undefined;
  /** 起线程的口子：用例借它数并发。 */
  readonly spawn?: WorkerFactory | undefined;
}

export interface Converted {
  readonly text: string;
  /** 送转换前截过 HTML。 */
  readonly truncated: boolean;
}

/** 进程内信号量：同时最多 `MAX_CONCURRENT_CONVERSIONS` 个线程。 */
let running = 0;
const waiting: (() => void)[] = [];

function acquire(signal: AbortSignal | undefined): Promise<void> {
  if (running < MAX_CONCURRENT_CONVERSIONS) {
    running += 1;
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const grant = (): void => {
      signal?.removeEventListener('abort', onAbort);
      running += 1;
      resolve();
    };
    const onAbort = (): void => {
      const at = waiting.indexOf(grant);
      if (at >= 0) {
        waiting.splice(at, 1);
      }
      reject(signal?.reason);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    waiting.push(grant);
  });
}

function release(): void {
  running -= 1;
  waiting.shift()?.();
}

const defaultSpawn: WorkerFactory = (source, options) => new Worker(source, options);

function runWorker(html: string, options: ConvertOptions): Promise<string> {
  const worker = (options.spawn ?? defaultSpawn)(WORKER_SOURCE, {
    eval: true,
    workerData: { url: coreModuleUrl(), html },
    resourceLimits: { maxOldGenerationSizeMb: WORKER_HEAP_MB },
  });
  return new Promise<string>((resolve, reject) => {
    let done = false;
    // 等线程真的退出再交结果：信号量随结果释放，线程没退就放下一个进来，同时活着的会超过上限。
    const finish = (settle: () => void): void => {
      if (done) {
        return;
      }
      done = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      void worker.terminate().then(settle, settle);
    };
    const onAbort = (): void => finish(() => reject(options.signal?.reason));
    const timer = setTimeout(
      () => finish(() => resolve(CONVERT_TIMEOUT_HTML)),
      options.timeoutMs ?? CONVERT_TIMEOUT_MS,
    );
    options.signal?.addEventListener('abort', onAbort, { once: true });
    worker.once('message', (reply: WorkerReply) =>
      finish(() =>
        resolve(reply.ok && typeof reply.text === 'string' ? reply.text : UNCONVERTIBLE_HTML),
      ),
    );
    worker.once('error', () => finish(() => resolve(UNCONVERTIBLE_HTML)));
  });
}

/**
 * HTML 转 Markdown。嵌套过深、转换出错交回 `UNCONVERTIBLE_HTML`，超时交回
 * `CONVERT_TIMEOUT_HTML`；取消时以取消原因拒绝。
 */
export async function htmlToMarkdown(
  html: string,
  options: ConvertOptions = {},
): Promise<Converted> {
  options.signal?.throwIfAborted();
  const truncated = html.length > MAX_CONVERT_CHARS;
  const input = truncated ? html.slice(0, MAX_CONVERT_CHARS) : html;
  if (htmlDepth(input) > MAX_HTML_DEPTH) {
    return { text: UNCONVERTIBLE_HTML, truncated };
  }
  await acquire(options.signal);
  try {
    return { text: await runWorker(input, options), truncated };
  } finally {
    release();
  }
}
