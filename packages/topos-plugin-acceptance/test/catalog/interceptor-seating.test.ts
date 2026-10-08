/**
 * 全部官方插件激活之后，一次运行上拦截器的**实际展开顺序**。
 *
 * ## 为什么住在验收包
 *
 * 座次是一条**跨包**约束：输出收录、溢出、历史压缩、三条注入、语言提醒、请求估算、
 * 步后整理分属五个官方插件与 core。只装一个插件的用例测不全它；而让某个插件
 * 为了这条用例 devDepend 另一个插件，删掉被依赖的插件时整棵依赖图就断了。
 * 验收包本来就装着全部官方插件，是这条不变量唯一合适的住处。
 *
 * ## 判据
 *
 * 快照是 `(id, order)` 逐项序列，**在座次键改名之前跑出来、改名之后逐字节不变**：
 * 座次键只是公示表上的名字，数字决定注入事件的 seq 次序，也就决定模型可见字节
 * 与缓存前缀——改名不许动它们中的任何一个。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { RUN_INTERCEPTOR_ORDERS, runInterceptors } from '@topos/core/extension';
import {
  capturePluginContributionGenerationSnapshot,
  materializePluginEventInterceptorGeneration,
} from '@topos/plugin-runtime';

import {
  createOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/cli-official-plugin-runtime.js';

let fixture: OfficialPluginRuntimeFixture | undefined;

beforeAll(async () => {
  fixture = await createOfficialPluginRuntimeFixture([
    'work',
    'subagent',
    'team',
    'workflow',
    'memory',
    'context',
    'artifact',
    'skill',
    'automation',
  ]);
});

afterAll(async () => {
  await fixture?.revoke();
});

/** 与 core `attachRunInterceptors` 同一个排序判据：先 order，同 order 按 id。 */
function seatedOrder(): readonly (readonly [string, number])[] {
  const generation = materializePluginEventInterceptorGeneration(
    capturePluginContributionGenerationSnapshot(fixture?.registry),
  );
  return [...runInterceptors(), ...generation.interceptors]
    .sort((left, right) =>
      left.order === right.order ? left.id.localeCompare(right.id) : left.order - right.order,
    )
    .map((one) => [one.id, one.order] as const);
}

describe('全部官方插件激活后的拦截器座次', () => {
  it('展开顺序与座次键改名之前逐项一致', () => {
    expect(seatedOrder()).toEqual([
      ['output-collector', 10],
      ['tool-output-spill', 20],
      ['context-compaction', 25],
      ['work-injection', 30],
      ['memory-injection', 40],
      ['language-reminder', 55],
      ['context-pressure', 60],
      ['memory-organizer', 70],
    ]);
  });

  /*
   * 运行级那条（随派生运行来去、闭着本次装配的实例）不在全局生成里，它的座位只能
   * 从公示表读。表上的数字集合同样钉死：改名只换键，九个数字一个都不许动。
   */
  it('公示表的数字集合与改名之前一致', () => {
    expect(Object.values(RUN_INTERCEPTOR_ORDERS).sort((a, b) => a - b)).toEqual([
      10, 20, 25, 30, 40, 50, 55, 60, 70,
    ]);
  });
});
