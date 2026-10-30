/**
 * 后台服务的 V8 编译缓存（`module.enableCompileCache()`，Node ≥ 22.1）。
 *
 * 每次打开桌面端都要冷起一次后台服务，宿主、内核与插件的 JS 每次都从源码重新编译；开了
 * 缓存之后命中的模块跳过编译。收益小（实测中位数约 80 ms），所以**任何失败都静默降级**：
 * 不支持、目录写不了、接口抛错，都只是这一次没有缓存，不许因此起不来。
 *
 * **这个文件不许 import 本包或内核的任何东西**：它在入口脚本里、载入宿主之前被调用，
 * 它自己的依赖图越小，进缓存之前被编译的就越少。
 */
import * as nodeModule from 'node:module';
import os from 'node:os';
import path from 'node:path';

export type CompileCacheOutcome = 'enabled' | 'disabled' | 'unsupported' | 'failed';

interface CompileCacheStatus {
  readonly FAILED: number;
  readonly ENABLED: number;
  readonly ALREADY_ENABLED: number;
  readonly DISABLED: number;
}

/** `node:module` 里用得到的那一小块；旧版 Node 上两样都可能不存在。 */
export interface CompileCacheApi {
  readonly enableCompileCache?: (dir?: string) => { readonly status: number };
  readonly constants?: { readonly compileCacheStatus?: CompileCacheStatus };
  readonly flushCompileCache?: () => void;
}

const CACHE_DIRNAME = 'topos-compile-cache';

/**
 * 缓存放哪。
 *
 * **不放数据根，放每用户私有的系统缓存位置。** 两条理由：
 *
 *  1. 必须在载入宿主**之前**开，而那一刻数据根还没解析出来——解析规则（`--home` /
 *     `TOPOS_HOME` / 引导文件 / 缺省）住在 `main.ts` 的 `resolveStartup`，在入口里再抄一份
 *     就是第二份事实。
 *  2. 缓存是纯派生物（Node 按自身版本与源码哈希校验，对不上就重编），丢了只多付一次冷编译；
 *     放进数据根会跟着用户的备份走，而它不是用户数据。
 *
 * **但不能是多用户共享的目录**：缓存里是要被直接执行的字节码，别的用户能预先放进去的位置
 * 等于一条代码注入的路。macOS 的 `os.tmpdir()`（`/var/folders/…/T`）与 Windows 的
 * （`%LOCALAPPDATA%\Temp`）本来就是每用户私有；Linux 上它通常是全员共享的 `/tmp`，
 * 所以改用 XDG 缓存目录（缺省 `~/.cache`）。
 */
export function compileCacheDirOf(
  platform: NodeJS.Platform = process.platform,
  env: Readonly<Record<string, string | undefined>> = process.env,
  places: { readonly homedir: string; readonly tmpdir: string } = {
    homedir: os.homedir(),
    tmpdir: os.tmpdir(),
  },
): string {
  if (platform === 'darwin' || platform === 'win32') {
    return path.join(places.tmpdir, CACHE_DIRNAME);
  }
  const xdg = env.XDG_CACHE_HOME;
  const base =
    xdg !== undefined && path.isAbsolute(xdg) ? xdg : path.join(places.homedir, '.cache');
  return path.join(base, CACHE_DIRNAME);
}

export function enableSidecarCompileCache(
  api: CompileCacheApi = nodeModule as CompileCacheApi,
  dir: string = compileCacheDirOf(),
): CompileCacheOutcome {
  if (typeof api.enableCompileCache !== 'function') {
    return 'unsupported';
  }
  const status = api.constants?.compileCacheStatus;
  try {
    const result = api.enableCompileCache(dir).status;
    if (result === status?.ENABLED || result === status?.ALREADY_ENABLED) {
      return 'enabled';
    }
    // 用户用 `NODE_DISABLE_COMPILE_CACHE` 关掉时 Node 自己报这一档，照办。
    return result === status?.DISABLED ? 'disabled' : 'failed';
  } catch {
    return 'failed';
  }
}

export type CompileCacheFlushOutcome = 'flushed' | 'unsupported' | 'failed';

/**
 * 就绪之后推迟多久再落盘。落盘是**同步**写一批文件（首次或缓存变脏时上千个），而就绪那一刻
 * 正是界面首轮请求涌进来的时候；推到首轮请求过去之后，不与它们抢事件循环。在这之前退出的，
 * Node 照旧在退出时落盘，与改动之前相同。
 */
const FLUSH_DELAY_MS = 5_000;

export interface CompileCacheFlushDeps {
  readonly api?: CompileCacheApi;
  /** 把落盘排到以后。缺省是一个不拖住进程退出的定时器。 */
  readonly defer?: (job: () => void) => void;
}

function deferUnref(job: () => void): void {
  setTimeout(job, FLUSH_DELAY_MS).unref();
}

/**
 * **就绪之后主动把编译缓存落盘**（`module.flushCompileCache()`，Node ≥ 22.10 / 23.0）。
 *
 * 从前缓存只在进程正常退出时写：每一次退出都要付这次写盘（macOS 实测缓存为空时退出多 0.56 s），
 * 而被壳 8 s 硬杀、被任务管理器结束的那一次一个字节都不写，缓存就可能永远建不起来。
 * 打包的 Node：macOS 原生包 v24、Windows 包 v22.17，都有这个接口；没有时如实记「不支持」。
 */
export function scheduleCompileCacheFlush(
  mark: (phase: string, detail?: Readonly<Record<string, CompileCacheFlushOutcome>>) => void,
  deps: CompileCacheFlushDeps = {},
): void {
  const api = deps.api ?? (nodeModule as CompileCacheApi);
  const defer = deps.defer ?? deferUnref;
  defer(() => {
    mark('compile-cache.flush', { outcome: flushOnce(api) });
  });
}

function flushOnce(api: CompileCacheApi): CompileCacheFlushOutcome {
  if (typeof api.flushCompileCache !== 'function') {
    return 'unsupported';
  }
  try {
    api.flushCompileCache();
    return 'flushed';
  } catch {
    return 'failed';
  }
}
