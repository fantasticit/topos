/**
 * 架构验收：core 的拦截器座次表**不含官方插件的领域词**。
 *
 * 为什么住在验收包：这条门禁必须逐个写出官方插件的能力名，而平台包的测试只许用
 * synthetic 夹具（design §20.1）。core 自己那一半（`test/composition/interceptor-seat-neutrality.test.ts`）
 * 用阶段词表白名单守键名；这里用官方领域词黑名单守键名与表上的文档注释。
 *
 * 座次键描述的是"这个座位在一步里做什么"（观察输出、改写历史、注入、估算请求、步后整理），
 * 不是"谁坐在这里"。键上一旦写回能力名，core 就又认识了一块能力：删掉那个插件，表上
 * 留一个没人坐的具名座位；换一个插件坐进去，名字就开始说谎。
 *
 * 两层都扫：**键**（运行期可见的那张表）与**源码里那张表的整段文字**（文档注释 + 表体）。
 * 只扫键的话，注释里写着"记忆注入坐 40"一样把领域知识留在了 core。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { RUN_INTERCEPTOR_ORDERS } from '@topos/core/extension';

const INTERCEPTORS_SOURCE = path.resolve(
  process.cwd(),
  '../topos-core/src/composition/interceptors.ts',
);

/**
 * 插件领域词：官方插件的能力名与它们曾经占据座次键的说法。
 * 泛义词（`workspace`、`InMemory`）不在里面——下面用词边界匹配，`work` 不吃 `workspace`。
 */
const DOMAIN_WORDS =
  /\b(memory|work|work-?item|team|member|subagent|artifact|workflow|external|context|spill|compaction|collector|organizer|inbox|wiki|skill|mcp|automation|pet|image)\b|记忆|工作项|子代理|产物|团队|成员|工作流|上下文|溢出|压缩|收件箱|收录/iu;

/** 截出 `RUN_INTERCEPTOR_ORDERS` 的文档注释与表体。截不到就是门禁本身坏了，当场红。 */
function seatTableSource(source: string): string {
  const tableAt = source.indexOf('export const RUN_INTERCEPTOR_ORDERS');
  const docAt = source.lastIndexOf('/**', tableAt);
  const endAt = source.indexOf('});', tableAt);
  if (tableAt < 0 || docAt < 0 || endAt < 0) {
    throw new Error('找不到座次表的源码段，门禁无法判定');
  }
  return source.slice(docAt, endAt);
}

describe('座次表领域中性', () => {
  it('座次键一个插件领域词都不含', () => {
    const offenders = Object.keys(RUN_INTERCEPTOR_ORDERS).filter((key) => DOMAIN_WORDS.test(key));
    expect(offenders).toEqual([]);
  });

  it('座次表的文档注释与表体一个插件领域词都不含', async () => {
    const source = await readFile(INTERCEPTORS_SOURCE, 'utf8');
    const offenders = seatTableSource(source)
      .split('\n')
      .filter((line) => DOMAIN_WORDS.test(line));
    expect(offenders).toEqual([]);
  });

  it('门禁自身有区分力：旧的具名座次键会被认出来', () => {
    for (const legacy of ['memory-injection', 'subagent-inbox', 'output-collector', 'spill']) {
      expect(DOMAIN_WORDS.test(legacy)).toBe(true);
    }
    expect(DOMAIN_WORDS.test('workspace')).toBe(false);
  });
});
