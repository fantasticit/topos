/**
 * `test/prompt/` 的共用替身。
 *
 * 端口是**必选注入**且没有缺省实现（见 `src/prompt/ports.ts` 的理由），因此测试必须
 * 自带替身。假文件系统刻意保留「目录不存在就抛错」这条语义：真实现也这样，
 * 若替身在这里宽容，装配缺目录的行为就永远测不出来。
 */
import type { Disposer } from '@/registry';
import { createDisposer } from '@/registry';
import type { PromptChangeListener, PromptFileSystem, PromptWatcher } from '@/prompt';

export interface FakePromptFs extends PromptFileSystem {
  /** 就地改写一个文件（热重载测试用）。 */
  write(path: string, contents: string): void;
  remove(path: string): void;
  /** 读过多少次——用于验证缓存确实生效。 */
  readonly reads: () => number;
}

function parentOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index <= 0 ? '/' : path.slice(0, index);
}

export function createFakePromptFs(initial: Readonly<Record<string, string>>): FakePromptFs {
  const files = new Map<string, string>(Object.entries(initial));
  let reads = 0;

  const dirExists = (dir: string): boolean =>
    [...files.keys()].some((path) => parentOf(path) === dir);

  return {
    write(path: string, contents: string): void {
      files.set(path, contents);
    },
    remove(path: string): void {
      files.delete(path);
    },
    reads: () => reads,

    async list(dir: string): Promise<readonly string[]> {
      if (!dirExists(dir)) {
        throw new Error(`ENOENT: 目录不存在 ${dir}`);
      }
      return [...files.keys()].filter((path) => parentOf(path) === dir).sort();
    },

    async read(path: string): Promise<string> {
      const contents = files.get(path);
      if (contents === undefined) {
        throw new Error(`ENOENT: 文件不存在 ${path}`);
      }
      reads += 1;
      return contents;
    },
  };
}

export interface FakePromptWatcher extends PromptWatcher {
  /** 模拟一次文件变更通知。 */
  fire(dir: string, path: string): void;
  /** 当前仍在监听的目录（撤销后应为空）。 */
  watching(): readonly string[];
}

export function createFakePromptWatcher(): FakePromptWatcher {
  const listeners = new Map<string, Set<PromptChangeListener>>();

  return {
    watch(dir: string, onChange: PromptChangeListener): Disposer {
      const set = listeners.get(dir) ?? new Set<PromptChangeListener>();
      set.add(onChange);
      listeners.set(dir, set);
      return createDisposer(() => {
        set.delete(onChange);
        if (set.size === 0) {
          listeners.delete(dir);
        }
      });
    },
    fire(dir: string, path: string): void {
      for (const listener of listeners.get(dir) ?? []) {
        listener(path);
      }
    },
    watching: () => [...listeners.keys()],
  };
}

/**
 * 反复写入，直到监听端口真的报出变更为止。
 *
 * **为什么必须反复写，而不是写一次等久一点**：macOS 上 `fs.watch` 监听目录走 FSEvents，
 * 而 libuv 的 `FSEventStreamStart` 发生在另一条 CFRunLoop 线程上，`fs.watch()` 返回时
 * **并不等待它完成**。于是「watch() 已返回」不等于「已开始监听」，紧随其后的那次写入
 * 可能整个丢掉；而 FSEvents 只报 `kFSEventStreamEventIdSinceNow` 之后的事件，
 * 丢了不会补。「写一次 + 等 5 秒」因此是一个**必然偶发失败的结构**——
 * 等再久也等不来一个从未产生的通知，把超时调大只是把偶发失败调得更稀。
 *
 * 这个装载窗口是平台事实，不是被测代码的缺陷：`fs.watch` 没有 ready 事件可等，
 * 生产代码无从消除它。测试要做的是不去依赖那一次特定的写入。
 */
export async function writeUntilObserved(
  write: () => Promise<void>,
  observed: () => Promise<boolean> | boolean,
  options: { readonly attempts?: number; readonly interval?: number } = {},
): Promise<void> {
  const attempts = options.attempts ?? 30;
  const interval = options.interval ?? 100;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    await write();
    const deadline = Date.now() + interval;
    do {
      if (await observed()) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    } while (Date.now() < deadline);
  }
  throw new Error(`写入 ${attempts} 次、每次等 ${interval}ms，监听端口始终没有报出变更。`);
}

/** 抓住抛出的错误对象本身——只断言"抛了"不够，错误码属于契约。 */
export function captureError(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

export async function captureAsyncError(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  return undefined;
}
