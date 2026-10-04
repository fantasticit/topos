import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import type { RequestFrame, ServerFrame } from '@topos/core/protocol';

afterEach(cleanup);

function permissionFrame(id: string): RequestFrame {
  return {
    v: 1,
    runId: 'r',
    seq: 1,
    ts: 1,
    kind: 'request',
    id,
    request: {
      type: 'permission',
      violation: { kind: 'path.outside', path: '/x', workspaceRoot: '/w', access: 'write' },
    },
  } as RequestFrame;
}

function inputFrame(id: string): RequestFrame {
  return {
    v: 1,
    runId: 'r',
    seq: 1,
    ts: 1,
    kind: 'request',
    id,
    request: {
      type: 'input',
      prompt: '往哪走？',
      choices: [
        { id: 'e', label: '东' },
        { id: 'w', label: '西' },
      ],
    },
  } as RequestFrame;
}

function renderInput(session: {
  pendingRequests: readonly { id: string; request: RequestFrame['request'] }[];
  requestOutcomes?: Record<string, unknown>;
}) {
  render(
    <TranscriptPane
      transcript={applyFrame(emptyTranscript(), inputFrame('q1'))}
      session={
        {
          sessionId: 's',
          workspaceId: 'w',
          phase: 'idle',
          ...session,
        } as never
      }
    />,
  );
  return document.querySelector('[data-request="q1"]');
}

describe('提问卡片答完之后', () => {
  it('未决时只摆问题，不摆任何交互占位', () => {
    const card = renderInput({
      pendingRequests: [{ id: 'q1', request: inputFrame('q1').request }],
    });
    expect(card?.getAttribute('data-request-status')).toBe('pending');
    expect(card?.querySelector('[data-request-prompt]')).not.toBeNull();
    expect(card?.querySelectorAll('[data-request-choice]')).toHaveLength(0);
    expect(card?.querySelector('[data-request-answer]')).toBeNull();
  });

  it('连接器会话的未决提问在转录里照常摆出来——桌面端是它的兜底作答通道', () => {
    render(
      <TranscriptPane
        transcript={applyFrame(emptyTranscript(), inputFrame('q1'))}
        session={{
          sessionId: 'connector-binding-1',
          workspaceId: 'w',
          phase: 'needs-input',
          pendingRequests: [{ id: 'q1', request: inputFrame('q1').request }],
        }}
      />,
    );

    expect(document.querySelector('[data-request="q1"]')).not.toBeNull();
  });

  it('答完之后显示用户选了什么，且不再有可点的选项', () => {
    const card = renderInput({
      pendingRequests: [],
      requestOutcomes: { q1: { status: 'answered', value: '东', choiceId: 'e' } },
    });
    expect(card?.getAttribute('data-request-status')).toBe('answered');
    expect(card?.querySelector('[data-request-answer]')?.getAttribute('data-request-answer')).toBe(
      '东',
    );
    expect(card?.querySelectorAll('[data-request-choice]')).toHaveLength(0);
    /*
     * 卡片上现在有一枚展开正文的键（原生 `<summary>` 换成了真按钮），
     * 所以「不再有可点的选项」不能再按「一个 button 都没有」来断——那是把断言
     * 挂在了展开这件事上。判据挪到有区分力的那一层：**除了展开键之外，一个可点的
     * 东西都不许有**，任何一枚选项键回到这张卡上都会当场红。
     */
    expect(card?.querySelectorAll('button:not([data-request-disclosure])')).toHaveLength(0);
  });

  it('老的裸状态串照读，只是没有答案值', () => {
    const card = renderInput({ pendingRequests: [], requestOutcomes: { q1: 'answered' } });
    expect(card?.getAttribute('data-request-status')).toBe('answered');
    expect(card?.querySelector('[data-request-answer]')).toBeNull();
    expect(card?.querySelector('[data-request-prompt]')).not.toBeNull();
  });
});

describe('转录请求卡片', () => {
  it.each(['call', 'session', 'workspace', 'unknown'] as const)(
    '审批历史标记已提交选择并保留 %s 范围，不冒充持久化成功',
    (scope) => {
      const base = permissionFrame('ap1');
      const frame: RequestFrame = {
        ...base,
        request: {
          type: 'permission',
          violation: { kind: 'host.tool', tool: 'T' },
          candidates: scope === 'unknown' ? [] : [{ id: 'chosen', action: 'allow', scope }],
        },
      };
      render(
        <TranscriptPane
          transcript={applyFrame(emptyTranscript(), frame)}
          session={{
            sessionId: 's',
            workspaceId: 'w',
            phase: 'idle',
            pendingRequests: [],
            requestOutcomes: { ap1: { status: 'answered', candidateId: 'chosen' } },
          }}
        />,
      );
      const card = document.querySelector('[data-request="ap1"]');
      expect(card?.getAttribute('data-approval-stage')).toBe('submitted');
      expect(card?.getAttribute('data-approval-scope')).toBe(scope);
    },
  );
  it('外部工具审批展示访问地址，不把插件内部边界标识带进应用壳', () => {
    const frame: RequestFrame = {
      ...permissionFrame('ap-service'),
      request: {
        type: 'permission',
        toolName: 'remote__documents__search',
        violation: {
          kind: 'host.tool',
          tool: 'remote__documents__search',
          scope: 'external-service',
          address: 'https://127.0.0.1:9443/service',
        },
      },
    };
    render(
      <TranscriptPane
        transcript={applyFrame(emptyTranscript(), frame)}
        session={{
          sessionId: 's',
          workspaceId: 'w',
          phase: 'needs-input',
          pendingRequests: [{ id: 'ap-service', request: frame.request }],
        }}
      />,
    );

    const card = document.querySelector('[data-request="ap-service"]');
    expect(card?.querySelector('[data-request-tool="external"]')).not.toBeNull();
    expect(
      card?.querySelector('[data-request-address="https://127.0.0.1:9443/service"]'),
    ).not.toBeNull();
    expect(card?.querySelector('[data-request-violation]')).toBeNull();
  });

  it('未决 permission 在转录里只读，没有允许键', () => {
    render(
      <TranscriptPane
        transcript={applyFrame(emptyTranscript(), permissionFrame('ap1'))}
        session={{
          sessionId: 's',
          workspaceId: 'w',
          phase: 'needs-input',
          pendingRequests: [{ id: 'ap1', request: permissionFrame('ap1').request }],
        }}
      />,
    );
    expect(document.querySelector('[data-request="ap1"]')?.getAttribute('data-request-type')).toBe(
      'permission',
    );
    expect(
      document.querySelector('[data-request="ap1"]')?.getAttribute('data-request-status'),
    ).toBe('pending');
    expect(document.querySelector('[data-approval-allow]')).toBeNull();
    // 同上：展开键不算「允许键」，判据是除它以外一个可点的东西都没有。
    expect(
      document.querySelector('[data-request="ap1"] button:not([data-request-disclosure])'),
    ).toBeNull();
  });

  it('有 callId 的 permission 保留关联但按事件时序呈现', () => {
    const tool = (seq: number, callId: string): ServerFrame =>
      ({
        v: 1,
        runId: 'r',
        seq,
        ts: seq,
        kind: 'event',
        event: { type: 'tool.started', callId, name: callId, text: callId },
      }) as never;
    const permission: RequestFrame = {
      ...permissionFrame('ap1'),
      seq: 3,
      ts: 3,
      request: {
        type: 'permission',
        callId: 'c1',
        violation: { kind: 'path.outside', path: '/x', workspaceRoot: '/w', access: 'write' },
      },
    };
    render(
      <TranscriptPane
        transcript={applyFrame(
          applyFrame(applyFrame(emptyTranscript(), tool(1, 'c1')), tool(2, 'c2')),
          permission,
        )}
        session={{
          sessionId: 's',
          workspaceId: 'w',
          phase: 'needs-input',
          pendingRequests: [],
        }}
      />,
    );
    const first = document.querySelector('[data-call-id="c1"]');
    const second = document.querySelector('[data-call-id="c2"]');
    const card = document.querySelector('[data-request="ap1"]');
    expect(first).not.toBeNull();
    expect(card).not.toBeNull();
    expect(
      Boolean(
        first && card && first.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);
    expect(
      Boolean(
        second && card && second.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);
  });

  it('有 callId 的 permission 独立展示并保留关联', () => {
    const toolThenPermission = applyFrame(
      applyFrame(emptyTranscript(), {
        v: 1,
        runId: 'r',
        seq: 1,
        ts: 1,
        kind: 'event',
        event: { type: 'tool.started', callId: 'c1', name: 'Write', text: 'Write' },
      } as never),
      {
        ...permissionFrame('ap1'),
        seq: 2,
        ts: 2,
        request: {
          type: 'permission',
          callId: 'c1',
          violation: { kind: 'path.outside', path: '/x', workspaceRoot: '/w', access: 'write' },
        },
      },
    );
    const session = {
      sessionId: 's',
      workspaceId: 'w',
      phase: 'needs-input' as const,
      pendingRequests: [{ id: 'ap1', request: permissionFrame('ap1').request }],
    };
    render(<TranscriptPane transcript={toolThenPermission} session={session} />);
    const tool = document.querySelector('[data-call-id="c1"]');
    expect(tool?.querySelector('[data-request="ap1"]')).toBeNull();
    expect(document.querySelector('[data-request="ap1"]')?.getAttribute('data-request-for')).toBe(
      'c1',
    );
  });

  it('出队后卡片带 outcome 状态，不再 pending', () => {
    render(
      <TranscriptPane
        transcript={applyFrame(emptyTranscript(), permissionFrame('ap1'))}
        session={{
          sessionId: 's',
          workspaceId: 'w',
          phase: 'idle',
          pendingRequests: [],
          requestOutcomes: { ap1: 'rejected' },
        }}
      />,
    );
    expect(
      document.querySelector('[data-request="ap1"]')?.getAttribute('data-request-status'),
    ).toBe('rejected');
  });
});
