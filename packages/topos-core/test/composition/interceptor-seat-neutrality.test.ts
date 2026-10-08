/**
 * 平台门禁：core 的拦截器座次键**只由阶段词组成**。
 *
 * 座次键描述的是"这个座位在一步里做什么"（观察输出、改写历史、注入、估算请求、步后整理），
 * 不是"谁坐在这里"。键上一旦写回能力名，core 就又认识了一块能力：删掉那个插件，表上
 * 留一个没人坐的具名座位；换一个插件坐进去，名字就开始说谎。
 *
 * 这里用**白名单**：键按 `-` 切开后，每一段都必须是下面那张阶段词表里的词。平台包的测试
 * 只许用 synthetic 夹具（design §20.1），因此官方插件领域词的黑名单与文档注释扫描住在
 * 验收包（`plugin-acceptance/test/package/interceptor-seat-neutrality.test.ts`）。
 * 新增一个座位而需要一个新词时，先想清楚它描述的是阶段还是能力。
 */
import { describe, expect, it } from 'vitest';

import { RUN_INTERCEPTOR_ORDERS } from '@/composition/interceptors';

/** 描述「一步之中的哪个时刻、做哪类事」的词；`language-reminder` 是 core 自带的那一条。 */
const PHASE_WORDS = new Set([
  'output',
  'history',
  'request',
  'post',
  'step',
  'inject',
  'early',
  'late',
  'observe',
  'transform',
  'rewrite',
  'language',
  'reminder',
]);

function nonPhaseSegmentsOf(key: string): readonly string[] {
  return key.split('-').filter((segment) => !PHASE_WORDS.has(segment));
}

describe('座次表领域中性', () => {
  it('座次键的每一段都是阶段词', () => {
    const offenders = Object.keys(RUN_INTERCEPTOR_ORDERS).filter(
      (key) => nonPhaseSegmentsOf(key).length > 0,
    );
    expect(offenders).toEqual([]);
  });

  it('门禁自身有区分力：带能力名的键会被认出来，纯阶段键不会', () => {
    for (const named of ['fixture-alpha-inject', 'output-fixture-beta', 'gamma']) {
      expect(nonPhaseSegmentsOf(named).length).toBeGreaterThan(0);
    }
    expect(nonPhaseSegmentsOf('inject-early')).toEqual([]);
  });
});
