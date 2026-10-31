/**
 * 后台服务启动与收场的**阶段日志**（`openspec/changes/topos-desktop-quit-and-startup-latency`）。
 *
 * 每一行同时带两种时间：
 *
 *  - `mono`：`performance.now()`，自本进程起点算起的单调毫秒数。相邻两行相减就是那一段的耗时，
 *    不受系统改时间影响；第一行的值本身就是「Node 冷启动 + 载入宿主」那一段。
 *  - `wall`：墙钟（UTC，ISO 8601）。只用来与壳那份 `shell.log` 对齐。
 *
 * **只收阶段名与有界取值**（数目，或一个档位名），不收路径、工作区名、会话内容：
 * 这份日志要请用户原样发回来排障，它不许带用户数据。档位的闭集由各调用方自己定义
 * （校验模式、落盘结果……），这里不认识它们，只约束形状——见 {@link phaseValueText}。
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

/**
 * 附带取值：数目，或者调用方闭集里的一个档位名。**不许是路径或用户写的字。**
 *
 * 类型上只约束形状：档位的闭集归调用方（它们各自导出自己的联合类型），日志模块不该知道
 * 上层每个调用方有哪些档。形状由 {@link phaseValueText} 在写出时兜底。
 */
export type PhaseValue = number | string;

/** 字符串取值不像档位名时写出的替代值。 */
export const REDACTED_PHASE_VALUE = '<redacted>';

/** 档位名的形状：小写 ASCII 开头，只含小写字母、数字、`-`、`.`，有长度上限。 */
const PHASE_TOKEN = /^[a-z][a-z0-9.-]{0,31}$/u;

/**
 * 一个取值落进日志的样子。数目照写；字符串**只有像档位名时**才落原文——路径、带空格或 `=`
 * 的文本（会在 `键=值` 行里伪造出别的键）、中文、超长串一律换成 {@link REDACTED_PHASE_VALUE}。
 * 这是兜底，不是许可：调用方仍只该传自己闭集里的档位。
 */
export function phaseValueText(value: PhaseValue): string {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : REDACTED_PHASE_VALUE;
  }
  return PHASE_TOKEN.test(value) ? value : REDACTED_PHASE_VALUE;
}

export type PhaseMark = (phase: string, detail?: Readonly<Record<string, PhaseValue>>) => void;

export function phaseLine(
  phase: string,
  clock: PhaseClock = processClock,
  detail: Readonly<Record<string, PhaseValue>> = {},
): string {
  const extra = Object.entries(detail)
    .map(([key, value]) => ` ${key}=${phaseValueText(value)}`)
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
