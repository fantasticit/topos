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

describe('阶段日志的一行', () => {
  it('同时带单调时间与墙钟，分段耗时算得出来、也对得上壳那份日志', () => {
    const fields = fieldsOf(phaseLine('startup.ready', clock));

    expect(fields.phase).toBe('startup.ready');
    expect(fields.mono).toBe('1234.6ms');
    expect(fields.wall).toBe('2026-10-30T01:02:03.456Z');
  });

  it('附带的取值逐个成为键值，便于按键筛', () => {
    const fields = fieldsOf(
      phaseLine('startup.catalog', clock, { mode: 'structural', plugins: 28 }),
    );

    expect([fields.mode, fields.plugins]).toEqual(['structural', '28']);
  });
});

/**
 * **日志模块只约束形状，取值闭集归调用方。** 档位名由各调用方自己定义（校验模式、落盘结果……），
 * 日志模块不认识它们；它只保证写进去的是有界的档位名或数目——这份日志要请用户原样发回来，
 * 路径、带空格或 `=` 的自由文本（会伪造出一个键）一律不落原文。
 */
describe('阶段日志的取值', () => {
  it('调用方自定义的档位名原样写出，日志模块不必先认识它', () => {
    const fields = fieldsOf(phaseLine('startup.example', clock, { outcome: 'caller-defined' }));

    expect(fields.outcome).toBe('caller-defined');
  });

  it('不是有界档位名的字符串不落原文，也伪造不出别的键', () => {
    const line = phaseLine('startup.example', clock, { mode: '/Users/someone/项目 phase=forged' });
    const fields = fieldsOf(line);

    expect([fields.mode, fields.phase]).toEqual([REDACTED_PHASE_VALUE, 'startup.example']);
    expect(line.includes('/Users/someone')).toBe(false);
  });
});

describe('阶段日志的写出', () => {
  it('一次标记写出一行，按调用先后', () => {
    const lines: string[] = [];
    const mark = createPhaseLog((line) => lines.push(line), clock);

    mark('stop.begin');
    mark('stop.shutdownHost');

    expect(lines.map((line) => fieldsOf(line).phase)).toEqual(['stop.begin', 'stop.shutdownHost']);
  });

  it('写不下去时吞掉，不把启动或收场打断', () => {
    const mark = createPhaseLog(() => {
      throw new Error('EPIPE');
    }, clock);

    expect(() => {
      mark('startup.begin');
    }).not.toThrow();
  });
});
