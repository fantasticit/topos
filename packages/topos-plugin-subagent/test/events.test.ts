/**
 * D3 的可机检契约：**投影不得凭空拼接**（`topos-pluggable-core`）。
 *
 * core 不解释外置能力块的投影规则，也就机检不了它们——这条纪律只能由本包自己守。
 * 判据不自己写一份，用 core 转出的 `fabricatedStrings`（`@topos/core/extension`）。
 *
 * 另有一条**次版本兼容**的老账在这里一并守着（此前在 core 的
 * `test/session/run-settled.test.ts`）：`expert` 是次版本 12 增补的字段，老日志里没有
 * 它——读不回来就等于历史整段作废。判据从 `isModelVisible` 挪到了**这个包的投影表**，
 * 因为"这条事件模型看不看得见"现在由本包的注册回答，而不再是 core 的类型面。
 */
import { describe, expect, it } from 'vitest';

import {
  fabricatedStrings,
  modelVisibleProjectorOf,
  projectionKeyOf,
} from '@core/session/model-visible';
import { isModelVisible } from '@core/session/types';
import type { SubagentReportEvent } from '@core/session/types';

import { SUBAGENT_REPORT_EVENT, projectSubagentReport, subagentReportReplayEntry } from '@/events';
import { renderSubagentReport } from '@/report';

/** 一条**真实形状**的样本：正文由 `renderSubagentReport` 产出，与产线一模一样。 */
const SAMPLE: SubagentReportEvent = {
  type: 'subagent.report',
  text: renderSubagentReport({
    id: 's-1',
    status: 'completed',
    summary: '超时是 30 秒。',
    expert: 'scout',
  }),
  subagentId: 's-1',
  status: 'completed',
  expert: 'scout',
};

describe('子代理报告的投影规则', () => {
  it('测试宿主显式装配后，投影键上取得到规则', () => {
    expect(projectionKeyOf(SAMPLE)).toBe(SUBAGENT_REPORT_EVENT);
    expect(modelVisibleProjectorOf(SUBAGENT_REPORT_EVENT)).toBeTypeOf('function');
  });

  it('投影产物里一个字符串都不是投影时造出来的（D3）', () => {
    expect(fabricatedStrings(SAMPLE, projectSubagentReport(SAMPLE))).toEqual([]);
  });

  it('包裹说明来自事件正文而不是投影：换掉正文，投影就只搬得出换掉之后那一段', () => {
    const stripped: SubagentReportEvent = {
      type: 'subagent.report',
      text: '只有结论',
      subagentId: 's-1',
      status: 'completed',
    };
    const texts = projectSubagentReport(stripped).content.flatMap((block) =>
      block.kind === 'text' ? [block.text] : [],
    );

    expect(texts).toEqual(['只有结论']);
  });

  it('纯函数：同一个事件投两次逐字相同', () => {
    expect(projectSubagentReport(SAMPLE)).toEqual(projectSubagentReport(SAMPLE));
  });

  it('观察面保留已落盘全文，但不把结构化定位符复制到诊断条目', () => {
    const text = renderSubagentReport({
      id: 's-1',
      status: 'completed',
      summary: '超时是 30 秒。',
      expert: 'scout',
      locator: 'blob:sha256:report',
    });
    const event: SubagentReportEvent = {
      ...SAMPLE,
      text,
      locator: 'blob:sha256:report',
    };

    expect(subagentReportReplayEntry(event)).toEqual({
      kind: 'subagent-report',
      text,
      subagentId: 's-1',
      status: 'completed',
      expert: 'scout',
    });
    const withoutExpert: SubagentReportEvent = {
      type: event.type,
      text: event.text,
      subagentId: event.subagentId,
      status: event.status,
      ...(event.locator === undefined ? {} : { locator: event.locator }),
    };
    expect(subagentReportReplayEntry(withoutExpert)).toEqual({
      kind: 'subagent-report',
      text,
      subagentId: 's-1',
      status: 'completed',
    });
  });

  it('没有 expert 时仍是一条模型可见的合法事件——专家本来就可以不点', () => {
    const withoutExpert: SubagentReportEvent = {
      type: 'subagent.report',
      text: '查完了',
      subagentId: 's-1',
      status: 'completed',
    };

    expect(isModelVisible(withoutExpert)).toBe(true);
    expect(withoutExpert.expert).toBeUndefined();
  });
});
