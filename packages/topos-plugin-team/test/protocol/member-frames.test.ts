/**
 * 团队成员的线上帧（硬切 C6-1 起由本插件拥有，自 core `protocol/member` 迁入）。
 *
 * 成员是一个以成员身份跑起来的 agent——自己的会话日志、按它的专家白名单裁出来的工具面。
 * 这组用例守的是「界面必须回答的三个问题」：**谁在干**（成员名 + 专家）、**干什么**（任务 +
 * 挂在哪一项上）、**回来没有**（状态 + 结论），外加迁出之后新的一条：
 *
 *  - **类型在插件命名空间里**：`plugin.<pluginKey>.member-*`，core 不认识它们，解码器按
 *    `$unknown` 逃生舱原样转发，载荷一个字段都不磨掉；
 *  - **读端只认本插件的类型**：别家插件的同名本地段、或冒充的非命名空间类型都不是成员帧。
 */
import { describe, expect, it } from 'vitest';

import { decodeServerFrame, encodeFrame, type EventFrame } from '@topos/core/protocol';
import { parsePluginEventType, pluginEventType } from '@topos/plugin-contract';

import {
  MEMBER_FRAME_TYPES,
  MEMBER_PROGRESS_FRAME,
  MEMBER_REPORT_FRAME,
  MEMBER_STARTED_FRAME,
  MEMBER_STATUS_FRAME,
  MEMBER_VIEW_STATUSES,
  MEMBER_WAKEUP_EVENT,
  memberFrameOf,
  memberFramePayloadOf,
  memberProgressEvent,
  memberReportEvent,
  memberStartedEvent,
  memberStatusEvent,
  type MemberEvent,
} from '@/protocol/member-frames';
import { TEAM_PLUGIN_ID } from '@/runtime';

const head = { v: 2, runId: 'run-1', seq: 1, ts: 1 } as const;

function decodedEventOf(event: MemberEvent): Record<string, unknown> {
  const frame: EventFrame = { ...head, kind: 'event', event: memberFrameOf(event) };
  const decoded = decodeServerFrame(encodeFrame(frame));
  if (!decoded.ok || decoded.frame.kind !== 'event') {
    throw new Error('解码失败');
  }
  return decoded.frame.event as unknown as Record<string, unknown>;
}

/** 往返一趟：编成线上字节、解回来、再由读端取出载荷。 */
function roundTrip(event: MemberEvent): unknown {
  const payload = memberFramePayloadOf(decodedEventOf(event) as never);
  if (payload === undefined) {
    throw new Error('读端没认出成员帧');
  }
  return payload;
}

describe('成员帧 · 插件命名空间', () => {
  it('四类帧与唤醒事件的类型都由本插件的包名拼出，core 不认识它们', () => {
    for (const type of [...MEMBER_FRAME_TYPES, MEMBER_WAKEUP_EVENT]) {
      expect(parsePluginEventType(type)?.pluginKey).toBe(
        parsePluginEventType(pluginEventType(TEAM_PLUGIN_ID, 'x'))?.pluginKey,
      );
    }
    expect(new Set(MEMBER_FRAME_TYPES).size).toBe(4);
  });

  it('线上走 $unknown 逃生舱，载荷原样带过去', () => {
    const decoded = decodedEventOf(
      memberStartedEvent({ member: '排版', workItemId: 'w-7', expert: 'writer', task: '写' }),
    );

    expect(decoded.type).toBe('$unknown');
    expect(decoded.unknownType).toBe(MEMBER_STARTED_FRAME);
  });

  it('读端只认本插件的成员帧：别家同名本地段与非逃生舱帧都不是', () => {
    const foreign = {
      type: '$unknown',
      unknownType: pluginEventType('@fixture/other', 'member-started'),
      payload: { member: 'm', workItemId: 'w' },
    };
    const bare = { type: MEMBER_STARTED_FRAME, member: 'm', workItemId: 'w' };
    const arrayPayload = { type: '$unknown', unknownType: MEMBER_STARTED_FRAME, payload: [] };

    expect(memberFramePayloadOf(foreign)).toBeUndefined();
    expect(memberFramePayloadOf(bare)).toBeUndefined();
    expect(memberFramePayloadOf(arrayPayload)).toBeUndefined();
  });
});

describe('四类帧 · 编解码往返', () => {
  it('开始帧同时带得动成员名、专家、任务与它挂着的工作项，运行环境缺席时不写', () => {
    expect(
      roundTrip(
        memberStartedEvent({
          member: '排版',
          workItemId: 'w-7',
          expert: 'writer',
          task: '把三家端点的限流口径写成一页对照表',
        }),
      ),
    ).toEqual({
      type: MEMBER_STARTED_FRAME,
      member: '排版',
      workItemId: 'w-7',
      expert: 'writer',
      task: '把三家端点的限流口径写成一页对照表',
    });
    expect(
      roundTrip(
        memberStartedEvent({
          member: '幻灯片开发',
          workItemId: 'w-8',
          expert: 'slide-developer',
          task: '生成演示文稿',
          execution: { kind: 'local-cli', provider: 'claude-code' },
        }),
      ),
    ).toMatchObject({ execution: { kind: 'local-cli', provider: 'claude-code' } });
  });

  it('状态帧带得动终态与一句可读的原因；正常收尾不写原因', () => {
    expect(
      roundTrip(
        memberStatusEvent({
          member: '排版',
          workItemId: 'w-7',
          status: 'interrupted',
          reason: '团长在第 2 步撤回了这一项',
        }),
      ),
    ).toEqual({
      type: MEMBER_STATUS_FRAME,
      member: '排版',
      workItemId: 'w-7',
      status: 'interrupted',
      reason: '团长在第 2 步撤回了这一项',
    });
    expect(
      Object.hasOwn(
        memberStatusEvent({ member: 'm', workItemId: 'w-1', status: 'completed' }),
        'reason',
      ),
    ).toBe(false);
  });

  it('报告帧只有结论与一个定位符；没有溢出就不写定位符', () => {
    expect(
      roundTrip(
        memberReportEvent({
          member: '排版',
          workItemId: 'w-2',
          status: 'completed',
          summary: '结论：三家口径不一致。',
          locator: 'sha256:9f2b',
        }),
      ),
    ).toEqual({
      type: MEMBER_REPORT_FRAME,
      member: '排版',
      workItemId: 'w-2',
      status: 'completed',
      summary: '结论：三家口径不一致。',
      locator: 'sha256:9f2b',
    });
    expect(
      Object.hasOwn(
        memberReportEvent({ member: 'm', workItemId: 'w-1', status: 'completed', summary: 's' }),
        'locator',
      ),
    ).toBe(false);
  });

  it('进度帧只带成员、工作项与一句话，没有任何续接字段', () => {
    expect(
      roundTrip(memberProgressEvent({ member: '排版', workItemId: 'w-2', note: '正在读文件' })),
    ).toEqual({
      type: MEMBER_PROGRESS_FRAME,
      member: '排版',
      workItemId: 'w-2',
      note: '正在读文件',
    });
  });
});

describe('闭集与定位', () => {
  it('状态是闭集：interrupted 与 failed 分开', () => {
    expect([...MEMBER_VIEW_STATUSES]).toEqual(['running', 'completed', 'failed', 'interrupted']);
  });

  it('每一帧自带成员名与工作项标识，层级不在成员这一层表达', () => {
    const events: readonly MemberEvent[] = [
      memberStartedEvent({ member: '排版', workItemId: 'w-2', expert: 'writer', task: 't' }),
      memberStatusEvent({ member: '排版', workItemId: 'w-2', status: 'running' }),
      memberReportEvent({ member: '排版', workItemId: 'w-2', status: 'completed', summary: 's' }),
    ];

    for (const event of events) {
      expect({ member: event.member, workItemId: event.workItemId }).toEqual({
        member: '排版',
        workItemId: 'w-2',
      });
      expect(
        Object.keys(event).filter((key) => /parent|depth|level|indent|path/i.test(key)),
      ).toEqual([]);
    }
  });
});
