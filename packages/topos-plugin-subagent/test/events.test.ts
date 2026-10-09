/**
 * 报告事件的可机检契约（硬切 C5）：它是一条**插件命名空间下的扩展事件**，进模型靠写入时
 * 内联封存的投影，不靠在线投影器。
 *
 * 本文件钉住五件事：
 *
 *  - **投影不得凭空拼接**（D3）：封存的投影只搬运载荷里那段全文——判据用 core 转出的
 *    `fabricatedStrings`，不自己写一份；
 *  - **owner 不在也进模型**：全程不登记任何投影器，`deriveMessages` 照样把它放进模型历史；
 *  - **回放只读封存的历史卡**：转录回放出的那一帧就是封存的描述符，不问在线插件；
 *  - **作证与计量随事件封存**：派生会话由父会话派生，计量键与 manifest 登记的同一个；
 *  - **观察面是通用的 `presented`**：诊断页一行逐字沿用迁移前「专家 · 结局 · 正文首行」。
 */
import { describe, expect, it } from 'vitest';

import { deriveMessages } from '@core/session/derive';
import { fabricatedStrings, modelVisibleProjectorOf } from '@core/session/model-visible';
import { replayEvents } from '@core/session/replay';
import { sealedFactProblemOf } from '@core/session/sealed-facts';
import type { SessionEvent } from '@core/session/types';
import type { StoredRecord } from '@core/store/types';
import { isPluginEventType } from '@core/protocol/plugin-event';
import { parseDerivedSessionId } from '@core/protocol/derived-session';

import {
  SUBAGENT_REPORT_EVENT,
  subagentReportEvent,
  subagentReportPayloadOf,
  subagentReportReplayEntry,
  type SubagentReportPayload,
} from '@/events';
import { renderSubagentReport } from '@/report';
import { SUBAGENT_SESSION_MARK, childSessionIdOf } from '@/session-id';
import { SUBAGENT_DISPATCH_METRIC } from '@/wire';

const PARENT = 'parent-session';

function payloadOf(
  overrides: Partial<Omit<SubagentReportPayload, 'expert'>> & {
    readonly expert?: string | null;
  } = {},
): SubagentReportPayload {
  const { expert = 'researcher', ...rest } = overrides;
  return {
    text: renderSubagentReport({ id: 's-1', status: 'completed', summary: '超时是 30 秒。' }),
    subagentId: 's-1',
    status: 'completed',
    ...rest,
    // `null` 表示「没点专家」：载荷里干脆没有这个键。
    ...(expert === null ? {} : { expert }),
  };
}

/** 一条**真实形状**的样本：正文由 `renderSubagentReport` 产出，与产线一模一样。 */
const SAMPLE = subagentReportEvent({
  payload: payloadOf(),
  childSessionId: childSessionIdOf(PARENT, 's-1'),
  title: '课题研究员',
});

function recordsOf(events: readonly SessionEvent[]): readonly StoredRecord<SessionEvent>[] {
  return events.map((value, index) => ({ seq: index + 1, value }));
}

function textsOf(events: readonly SessionEvent[]): readonly string[] {
  return deriveMessages(PARENT, recordsOf(events)).messages.flatMap((message) =>
    message.content.flatMap((block) => (block.kind === 'text' ? [block.text] : [])),
  );
}

describe('子代理报告事件', () => {
  it('类型落在本插件的命名空间里，内核没有为它登记任何投影器', () => {
    expect(SAMPLE.type).toBe('extension');
    expect(SAMPLE.extType).toBe(SUBAGENT_REPORT_EVENT);
    expect(isPluginEventType(SAMPLE.extType)).toBe(true);
    expect(modelVisibleProjectorOf(SUBAGENT_REPORT_EVENT)).toBeUndefined();
  });

  it('owner 不在场，报告照样按封存的那一份进模型，且逐字等于载荷全文', () => {
    expect(textsOf([SAMPLE])).toEqual([SAMPLE.payload.text]);
  });

  it('封存的投影一个字符串都不是凭空造出来的（D3）', () => {
    if (SAMPLE.modelProjection?.kind !== 'operation') {
      throw new Error('报告事件必须内联封存模型投影');
    }
    expect(fabricatedStrings(SAMPLE, SAMPLE.modelProjection.operation as never)).toEqual([]);
  });

  it('包裹说明来自事件正文而不是投影：换掉正文，模型就只看得到换掉之后那一段', () => {
    const stripped = subagentReportEvent({
      payload: payloadOf({ text: '只有结论' }),
      childSessionId: childSessionIdOf(PARENT, 's-1'),
    });

    expect(textsOf([stripped])).toEqual(['只有结论']);
  });

  it('回放转录出的就是封存的历史卡：名字、终态、全文与执行记录入口，不带活动摘要', () => {
    const frames = replayEvents(recordsOf([SAMPLE]));
    const cards = frames.flatMap((frame) =>
      frame.type === '$unknown' && frame.unknownType === SUBAGENT_REPORT_EVENT
        ? [(frame.payload as { readonly display: unknown }).display]
        : [],
    );

    expect(cards).toEqual([
      {
        title: '课题研究员',
        avatar: { seed: 'researcher' },
        tag: '子代理',
        state: '已完成',
        status: 'done',
        key: 's-1',
        initiallyExpanded: false,
        blocks: [
          { kind: 'text', text: SAMPLE.payload.text, format: 'markdown' },
          {
            kind: 'derived-session',
            sessionId: childSessionIdOf(PARENT, 's-1'),
            label: '查看执行记录',
            title: '子代理执行记录',
            subject: '该子代理',
            settled: true,
          },
        ],
      },
    ]);
  });

  it('作证指向这名子代理的派生会话，写进父会话日志时校验通过；计量键与 manifest 同一个', () => {
    expect(parseDerivedSessionId(SAMPLE.derivedSessionId ?? '')).toEqual({
      parentId: PARENT,
      mark: SUBAGENT_SESSION_MARK,
      localId: 's-1',
    });
    expect(sealedFactProblemOf(SAMPLE, PARENT)).toBeUndefined();
    expect(sealedFactProblemOf(SAMPLE, 'another-session')).toBeDefined();
    expect(SAMPLE.metric).toEqual({ key: SUBAGENT_DISPATCH_METRIC, label: 'researcher' });
    const general = subagentReportEvent({
      payload: payloadOf({ expert: null }),
      childSessionId: childSessionIdOf(PARENT, 's-1'),
    });
    expect(general.metric).toEqual({ key: SUBAGENT_DISPATCH_METRIC });
  });

  it('观察面产通用 presented：诊断页一行是「专家 · 结局 · 正文首行」，全文进展开区', () => {
    const entry = subagentReportReplayEntry(SAMPLE);
    const firstLine = SAMPLE.payload.text.split('\n')[0];

    expect(entry).toEqual({
      kind: 'presented',
      eventType: 'extension',
      extType: SUBAGENT_REPORT_EVENT,
      owner: '',
      display: {
        title: 'researcher',
        tag: '子代理回报',
        summary: '已交付',
        state: firstLine,
        blocks: [{ kind: 'text', text: SAMPLE.payload.text, format: 'plain' }],
      },
    });
    const general = subagentReportReplayEntry(
      subagentReportEvent({
        payload: payloadOf({ expert: null, status: 'interrupted' }),
        childSessionId: childSessionIdOf(PARENT, 's-1'),
      }),
    );
    expect(general).toMatchObject({ display: { title: '通用子代理', summary: '已中止' } });
  });

  it('读回载荷只认本插件的报告事件', () => {
    expect(subagentReportPayloadOf(SAMPLE)?.subagentId).toBe('s-1');
    expect(subagentReportPayloadOf({ type: 'user.message' })).toBeUndefined();
    const foreign = { ...SAMPLE, extType: 'plugin.p_eA.report' } as { readonly type: string };
    expect(subagentReportPayloadOf(foreign)).toBeUndefined();
  });
});
