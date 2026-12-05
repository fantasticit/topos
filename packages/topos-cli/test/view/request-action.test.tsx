/**
 * 权限请求的操作说明：工具给出的一句「这次要做什么」从请求帧带到审批面板，原样打出一行。
 *
 * 命令行只跟这一项；单次说明、范围展开等面板改动不跟。
 * 只用中性夹具，断言字段来源与行的有无，不断言文案。
 */
import { render } from 'ink-testing-library';
import { describe, expect, it } from 'vitest';
import { PROTOCOL_MINOR_VERSION } from '@topos/core/protocol';
import type { PermissionRequest, RequestFrame } from '@topos/core/protocol';

import { admitRequest } from '@/view/requests.js';
import { PromptPanel } from '@/render/prompt.js';
import type { PromptView } from '@/render/types.js';

const ACTION = '示例操作甲';
const HEAD = {
  v: 2,
  vMinor: PROTOCOL_MINOR_VERSION,
  runId: 'r1',
  seq: 1,
  ts: 1_700_000_000_000,
} as const;

function promptOf(overrides: Partial<PermissionRequest> = {}): PromptView {
  const frame: RequestFrame = {
    ...HEAD,
    kind: 'request',
    id: 'req-1',
    request: {
      type: 'permission',
      violation: { kind: 'tool.side-effect', tool: 'fixture_tool_a', effect: 'external' },
      toolName: 'fixture_tool_a',
      callId: 'c1',
      candidates: [{ id: 'allow-call', action: 'allow', scope: 'call' }],
      ...overrides,
    },
  };
  const admission = admitRequest(frame);
  if (admission.verdict !== 'prompt') {
    throw new Error('权限请求应当成为一道审批题');
  }
  return admission.prompt;
}

function linesOf(prompt: PromptView): string[] {
  const { lastFrame, unmount } = render(<PromptPanel prompt={prompt} draft="" ascii />);
  const lines = (lastFrame() ?? '').split('\n');
  unmount();
  return lines;
}

describe('审批面板的操作说明', () => {
  it('请求带 action：审批题原样带着它', () => {
    const prompt = promptOf({ action: ACTION });

    expect(prompt.body.kind === 'approval' ? prompt.body.action : undefined).toBe(ACTION);
  });

  it('请求不带 action：审批题上没有这个字段', () => {
    const prompt = promptOf();

    expect(prompt.body.kind === 'approval' && Object.hasOwn(prompt.body, 'action')).toBe(false);
  });

  it('带 action 的面板比不带的多出恰好一行，且那一行含操作说明', () => {
    const without = linesOf(promptOf());
    const withAction = linesOf(promptOf({ action: ACTION }));
    const added = withAction.filter((line) => !without.includes(line));

    expect(withAction).toHaveLength(without.length + 1);
    expect(added).toHaveLength(1);
    expect(added[0]).toContain(ACTION);
    expect(without.some((line) => line.includes(ACTION))).toBe(false);
  });
});
