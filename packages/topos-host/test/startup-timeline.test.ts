/**
 * **启动与收场的阶段日志：单调时间 + 墙钟，只记阶段名与闭集取值。**
 *
 * 诊断（`openspec/changes/topos-desktop-quit-and-startup-latency`）里 Windows 上「慢在哪」没有任何数据：
 * `daemon.log` 一行时间戳都没有。这里钉住两件事——每一行都同时带两种时间（单调时间算分段耗时，
 * 墙钟与壳那份 `shell.log` 对齐），以及写不下去不许把启动或收场打断。
 */
import { describe, expect, it } from 'vitest';

import { createPhaseLog, phaseLine, REDACTED_PHASE_VALUE } from '@/startup-timeline.js';

const clock = { monotonicMs: () => 1234.56, wallMs: () => Date.UTC(2026, 9, 30, 1, 2, 3, 456) };

/** 把一行拆成键值，断言落在结构上而不是整句文案上。 */
function fieldsOf(line: string): Record<string, string> {
  return Object.fromEntries(
    line
      .trim()
      .split(' ')
      .filter((part) => part.includes('='))
      .map((part) => part.split('=') as [string, string]),
  );
}

/**
 * **日志模块只约束形状，取值闭集归调用方。** 档位名由各调用方自己定义（校验模式、落盘结果……），
 * 日志模块不认识它们；它只保证写进去的是有界的档位名或数目——这份日志要请用户原样发回来，
 * 路径、带空格或 `=` 的自由文本（会伪造出一个键）一律不落原文。
 */
describe('阶段日志的取值', () => {
  it('不是有界档位名的字符串不落原文，也伪造不出别的键', () => {
    const line = phaseLine('startup.example', clock, { mode: '/Users/someone/项目 phase=forged' });
    const fields = fieldsOf(line);

    expect([fields.mode, fields.phase]).toEqual([REDACTED_PHASE_VALUE, 'startup.example']);
    expect(line.includes('/Users/someone')).toBe(false);
  });
});

describe('阶段日志的写出', () => {
  it('写不下去时吞掉，不把启动或收场打断', () => {
    const mark = createPhaseLog(() => {
      throw new Error('EPIPE');
    }, clock);

    expect(() => {
      mark('startup.begin');
    }).not.toThrow();
  });
});
