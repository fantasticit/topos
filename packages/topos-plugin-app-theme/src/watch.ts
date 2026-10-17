import fs from 'node:fs';
import path from 'node:path';

import type { PluginBackgroundServiceContext } from '@topos/plugin-node-api';

import { themesRoot } from './store.js';
import { userThemesLocation, type ThemesLocation } from './user-themes.js';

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

/**
 * 主题清单的指纹：**只认看得见的那些事实**——相对路径、是不是目录、大小、修改时刻。
 *
 * 不读文件内容：这一趟只在防抖到期时走一次，而 `bump()` 每来一下都重置定时器，
 * 所以 `cp -r` 一整个主题的过程里一趟都不跑。实测中位耗时：15 个条目 0.3ms、
 * 150 个 1.5ms、900 个（300 套主题）8.0ms。读内容换来的那点精度抵不上把一次目录
 * 遍历变成一次全量读盘——**但它也不是免费的，别当成零成本**。
 *
 * **读不动就当变了**（返回一个一次性的值）：宁可多广播一条让客户端重读，
 * 也不能因为一次 `EACCES` 把后续真实改动全咽掉。
 *
 * ## 看不出来的那几种改动（元数据级指纹的固有边界）
 *
 * - **保时间戳的等长覆盖写**。`rsync -t --inplace`、`touch -r ref`、解压后回填时间戳
 *   都是这个形状：内容换了、字节数相同、`mtime` 又被还原回去，指纹逐字节一致。
 *   **不是"同一毫秒内改两次"那回事**——macOS/APFS 的 `mtimeMs` 带亚微秒精度
 *   （实测 `1789104463360.8975`，`mtimeNs` 到纳秒），200 次背靠背等长改写一次都没撞上。
 *   反过来，在 1 秒分辨率的卷（HFS+）上这个口子宽一千倍。
 * - **只改 mode 或归属**。`chmod 000 themes/<id>/theme.json` 是用户看得见的改动
 *   （`readUserSkin` 拿到 EACCES 就把那张主题卡片从清单里静默去掉），而指纹没有
 *   mode 这一项。
 *
 * 两种都够刁钻，真要收口就得读内容哈希。记在这里是为了将来有人撞上时不必重新查一遍。
 */
function skinFingerprint(root: string): string {
  try {
    const names = fs.readdirSync(root, { recursive: true, encoding: 'utf8' }).sort();
    return names
      .map((name) => {
        const stat = fs.statSync(path.join(root, name), { throwIfNoEntry: false });
        if (stat === undefined) {
          return `${name}:gone`;
        }
        return `${name}:${stat.isDirectory() ? 'd' : 'f'}:${String(stat.size)}:${String(stat.mtimeMs)}`;
      })
      .join('\n');
  } catch {
    return `unreadable:${String(Date.now())}:${String(Math.random())}`;
  }
}

export interface SkinWatch {
  close(): void;
}

/**
 * 看着**用户级**的主题目录（平台 `dataDir` 下的 `themes`）。
 *
 * 生命周期挂在用户作用域上：宿主是一个长驻进程，主题不属于任何一条会话，
 * 因此这个句柄由 `ToposHost` 持有并在 `dispose()` 时收掉。**必须收**——
 * `fs.watch` 在 macOS 上是一个 FSEvents 流，漏掉一个就是一个句柄泄漏。
 *
 * 目录不存在先建出来：用户第一次往里放主题正是这一刻，而"等目录出现再开始看"
 * 需要再看一层父目录，换来的只是少建一个我们自己的空目录。
 */
export function watchUserSkins(options: {
  readonly themes: ThemesLocation;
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
  const root = themesRoot(options.themes);
  /*
   * **事件不等于改动。**
   *
   * 广播出去的那条 `desktop/appearance` 会让每个连着的客户端重读一遍主题清单，
   * 所以清单没变的时候广播就是纯噪声。而噪声不是理论上的：下面那句
   * `mkdirSync(root)` 紧接着开流，macOS 的 FSEvents 会把**这个目录刚被创建**
   * 投递给随后起来的那条流——目录里空无一物，照样响一下。
   *
   * 这曾经是 `desktop-theme-wire` 那几条"恰好一条信封"用例的 flaky 根因：
   * 它们数出几条，数的其实是"那一下有没有落进防抖窗口"这场墙钟赛跑。
   * 先前的对策是在宿主起来之前预建目录，靠的是把距离拉到 FSEvents 合并窗口之外
   * ——**那仍然是余量，不是不变量**，负载一重就被吃掉。
   *
   * 现在改成比内容：防抖到期时算一次清单指纹，与上次相同就不广播。空目录刚建出来
   * 指纹与初值相同，那一下于是结构性地消失，不依赖任何一段墙钟距离。
   */
  /*
   * **`undefined` 是"还没取过快照"，不是某个合法指纹。** 别拿 `''` 当哨兵：空目录的
   * 指纹恰好就是 `''`，两者一撞，"开流前取基线"这件事就成了可以删掉而无人察觉的死代码
   * ——今后谁给指纹加个版本前缀或换成 JSON，头条那一发会静默回来。
   */
  let fingerprint: string | undefined;
  const gate = coalescedNotifier({
    ...options,
    onChange: () => {
      const next = skinFingerprint(root);
      if (next === fingerprint) {
        return;
      }
      /*
       * **先播，播成了再记。** 反过来写的话，`onChange` 抛一次（往一条正在断开的
       * 连接上写就会）就不只是丢一条广播——那次改动被当成"已经播过"消费掉，
       * 后续同一状态的事件再也不会播。
       */
      options.onChange();
      fingerprint = next;
    },
  });
  let watcher: fs.FSWatcher | undefined;
  try {
    fs.mkdirSync(root, { recursive: true });
    /*
     * **基线必须在开流之前取。** FSEvents 会把建流前一小段时间里的改动补投给这条流，
     * 基线取晚了就把它们当成"开流后的新改动"又播一遍。
     *
     * 那段窗口有多宽（唯一变量是 mkdir 离开流的间隔，`mkdirSync` 一律执行、一律空操作，
     * 每档 20 轮）——**三组读数放在一起看**：
     *
     * | 建于开流前          | 0ms   | 5ms   | 10ms | 20ms 起 |
     * | ------------------- | ----- | ----- | ---- | ------- |
     * | openspec 原始读数   | 17/20 | 13/20 | 0/20 | —       |
     * | 本次重测            | 18/20 | 15/20 | 1/20 | 0/20    |
     * | 独立 review 的读数  | 5/20  | 0/20  | 0/20 | 0/20    |
     *
     * **这个数是本机读数，不是常数**（`openspec/changes/topos-skin-watch-self-event`
     * 原文就带着这句对冲）：三组之间 5ms 那一档从 15/20 到 0/20，定性都能反过来。
     * 差异本身就是论据——**正因为它这么飘，把正确性押在这段距离上才是错的**，
     * 而下面的指纹比较一点都不依赖它。
     */
    fingerprint = skinFingerprint(root);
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
 * `themes` 取成惰性的：宿主的字段初始化早于构造函数体，直接取值会读到 undefined。
 */
export function createSkinWatchPool(options: {
  readonly themes: () => ThemesLocation;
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
        themes: options.themes(),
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

/** 统一插件后台服务入口；无客户端外观能力时明确退化为空服务。 */
export function startThemeDirectoryWatch(context: PluginBackgroundServiceContext): SkinWatchPool {
  if (context.clientAppearance === undefined) {
    return {
      retain: () => () => undefined,
      close: () => undefined,
    };
  }
  return createSkinWatchPool({
    themes: () =>
      userThemesLocation({ home: context.home, layout: context.runtime?.layout }, context.userId),
    onChange: () => context.clientAppearance?.changed(),
  });
}
