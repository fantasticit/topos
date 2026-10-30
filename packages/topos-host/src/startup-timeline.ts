/**
 * 后台服务启动与收场的**阶段日志**（`openspec/changes/topos-desktop-quit-and-startup-latency`）。
 *
 * 每一行同时带两种时间：
 *
 *  - `mono`：`performance.now()`，自本进程起点算起的单调毫秒数。相邻两行相减就是那一段的耗时，
 *    不受系统改时间影响；第一行的值本身就是「Node 冷启动 + 载入宿主」那一段。
 *  - `wall`：墙钟（UTC，ISO 8601）。只用来与壳那份 `shell.log` 对齐。
 *
 * **只收阶段名与闭集取值**（数目、校验模式、结果档位），不收路径、工作区名、会话内容：
 * 这份日志要请用户原样发回来排障，它不许带用户数据。
 *
 * 写进的是被 `captureStderr` 接管的那条 stderr，因此落进 `daemon.log`。
 */

export interface PhaseClock {
  readonly monotonicMs: () => number;
  readonly wallMs: () => number;
}

export const processClock: PhaseClock = {
  monotonicMs: () => performance.now(),
  wallMs: () => Date.now(),
};

/** 附带取值：数目，或者一个闭集里的档位名。**不许是路径或用户写的字。** */
export type PhaseValue = number | 'structural' | 'full' | 'flushed' | 'unsupported' | 'failed';

export type PhaseMark = (phase: string, detail?: Readonly<Record<string, PhaseValue>>) => void;

export function phaseLine(
  phase: string,
  clock: PhaseClock = processClock,
  detail: Readonly<Record<string, PhaseValue>> = {},
): string {
  const extra = Object.entries(detail)
    .map(([key, value]) => ` ${key}=${String(value)}`)
    .join('');
  const mono = clock.monotonicMs().toFixed(1);
  const wall = new Date(clock.wallMs()).toISOString();
  return `[topos-host] phase=${phase} mono=${mono}ms wall=${wall}${extra}\n`;
}

/** 一个写阶段日志的函数。**写不下去就吞掉**：一行排障日志不许把启动或收场打断。 */
export function createPhaseLog(
  write: (line: string) => void,
  clock: PhaseClock = processClock,
): PhaseMark {
  return (phase, detail) => {
    try {
      write(phaseLine(phase, clock, detail));
    } catch {
      // 同 `health/log.ts` 那条原则：日志写不下来不是服务出错的理由。
    }
  };
}
