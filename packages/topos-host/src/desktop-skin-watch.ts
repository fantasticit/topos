import fs from 'node:fs';

import { themesRoot } from '@topos/plugin-app-theme';

/**
 * 同一批改动的静默期。
 *
 * 编辑器保存一个文件普遍是"写临时文件 → rename 覆盖"，一次保存就是好几个
 * 文件系统事件；拷一个主题目录进来更是每个文件一次。挨个转发出去，界面会为
 * 一次操作重列好几遍清单，而每一遍都带着几 MB 的壁纸。
 */
const DEFAULT_QUIET_MS = 150;

/** 定时器接缝。用例注入自己那一套，好把静默期捏在手里，不必真的等墙钟。 */
export interface WatchTimers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const REAL_TIMERS: WatchTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

export interface CoalescedNotifier {
  /** 又来了一下改动。静默期重新计时。 */
  bump(): void;
  close(): void;
}

export function coalescedNotifier(options: {
  readonly onChange: () => void;
  readonly quietMs?: number;
  readonly timers?: WatchTimers;
}): CoalescedNotifier {
  const timers = options.timers ?? REAL_TIMERS;
  const quietMs = options.quietMs ?? DEFAULT_QUIET_MS;
  let pending: unknown;
  let closed = false;
  const cancel = (): void => {
    if (pending !== undefined) {
      timers.clear(pending);
      pending = undefined;
    }
  };
  return {
    bump() {
      if (closed) {
        return;
      }
      cancel();
      pending = timers.set(() => {
        pending = undefined;
        options.onChange();
      }, quietMs);
    },
    close() {
      closed = true;
      cancel();
    },
  };
}

export interface SkinWatch {
  close(): void;
}

/**
 * 看着**用户级**的主题目录（`<home>/desktop/themes`）。
 *
 * 生命周期挂在用户作用域上：宿主是一个长驻进程，主题不属于任何一条会话，
 * 因此这个句柄由 `ToposHost` 持有并在 `dispose()` 时收掉。**必须收**——
 * `fs.watch` 在 macOS 上是一个 FSEvents 流，漏掉一个就是一个句柄泄漏。
 *
 * 目录不存在先建出来：用户第一次往里放主题正是这一刻，而"等目录出现再开始看"
 * 需要再看一层父目录，换来的只是少建一个我们自己的空目录。
 */
export function watchUserSkins(options: {
  readonly home: string;
  readonly onChange: () => void;
  readonly quietMs?: number;
  readonly timers?: WatchTimers;
  readonly onError?: (error: unknown) => void;
  /**
   * 文件系统接缝。**用例注入自己那一份**——「有没有要递归」在 macOS 上从行为
   * 看不出来（那里非递归的 `fs.watch` 照样报子目录里的改动），而在 Linux 上
   * 差别是"编辑器里改一行颜色收不收得到事件"。判据只能落在这一层。
   */
  readonly watch?: typeof fs.watch;
}): SkinWatch {
  const root = themesRoot(options.home);
  const gate = coalescedNotifier(options);
  let watcher: fs.FSWatcher | undefined;
  try {
    fs.mkdirSync(root, { recursive: true });
    watcher = openWatcher(options.watch ?? fs.watch, root, () => {
      gate.bump();
    });
    /*
     * 看着一个目录不该成为进程退不掉的理由：宿主的收场路径按自己的顺序拆，
     * 这条流在事件循环里挂着计数只会让"该退的时候退不掉"。
     */
    watcher.unref();
    watcher.on('error', (error: unknown) => {
      options.onError?.(error);
    });
  } catch (error: unknown) {
    /*
     * **看不了就算了，但不许把宿主带走。**
     *
     * 没有 inotify 配额、目录建不出来、平台不支持——这些都只该退化成
     * "改了主题要重启才看得见"，而不是整个 sidecar 起不来。
     */
    options.onError?.(error);
  }
  return {
    close() {
      gate.close();
      watcher?.close();
      watcher = undefined;
    },
  };
}

export interface SkinWatchPool {
  /** 占一份。第一份开流，最后一份归还时关流；归还是幂等的。 */
  retain(): () => void;
  close(): void;
}

/**
 * 一条**按占用计数开合**的主题目录监视。
 *
 * 计数挂在"有没有客户端连着"上：没人看的时候不该有一条 FSEvents 流挂着，
 * 而连着三个窗口时也只该有一条——广播是宿主那一侧的事，不是每条连接各看一遍
 * 同一个目录。生命周期终点是宿主进程（用户作用域），`close()` 由 `dispose()` 调。
 *
 * `home` 取成惰性的：宿主的字段初始化早于构造函数体，直接取值会读到 undefined。
 */
export function createSkinWatchPool(options: {
  readonly home: () => string;
  readonly onChange: () => void;
  readonly report?: (line: string) => void;
  /** 真正去开流的那一手。用例注入自己的，好把开合数得出来。 */
  readonly open?: typeof watchUserSkins;
}): SkinWatchPool {
  const report = options.report ?? ((line: string) => process.stderr.write(line));
  const open = options.open ?? watchUserSkins;
  let held = 0;
  let watch: SkinWatch | undefined;
  /**
   * **收场是终态。** `close()` 只把 `held` 归零挡不住后面的事：宿主的
   * `dispose()` 跑完之后，各条连接的 `socket.on('close', stop)` 才陆续到
   * （`listen.ts`），那几次归还会把计数扣成负数——而负数再也回不到 0，此后每一次
   * `retain()` 都开一条永远等不到 `held === 0` 的流。
   *
   * 闭锁**只做在 `retain()` 这一处**，不在归还那一侧再加一道：收场之后 `held`
   * 不再被任何人读（新的占用一律不开流），所以"防它变负"是一条永远观测不到的
   * 分支——手工变异检验里把它去掉，15 条用例一条都没红。两处闭锁只是看着稳。
   */
  let closed = false;
  const stop = (): void => {
    watch?.close();
    watch = undefined;
  };
  return {
    retain() {
      if (closed) {
        return () => undefined;
      }
      held += 1;
      watch ??= open({
        home: options.home(),
        onChange: options.onChange,
        onError: (error: unknown) => {
          report(`[topos-host] 主题目录看不住：${String(error)}\n`);
        },
      });
      let released = false;
      return () => {
        // 同一条连接的收尾可能走两遍（关闭与出错各一次），不许把别人的份也扣掉。
        if (released) {
          return;
        }
        released = true;
        held -= 1;
        if (held === 0) {
          stop();
        }
      };
    },
    close() {
      closed = true;
      held = 0;
      stop();
    },
  };
}

/**
 * 主题的内容在 `themes/<id>/theme.json` 里，因此**必须递归**：只看顶层的话，
 * 用户在编辑器里改一行颜色是一个事件都收不到的。
 *
 * 递归在个别平台上不支持（Node 会抛 `ERR_FEATURE_UNAVAILABLE_ON_PLATFORM`），
 * 那时退回只看顶层——"拷一个目录进来"仍然感知得到，比什么都不看强。
 */
function openWatcher(watch: typeof fs.watch, root: string, onEvent: () => void): fs.FSWatcher {
  try {
    return watch(root, { recursive: true }, onEvent);
  } catch {
    return watch(root, onEvent);
  }
}
