/**
 * 审批面板对单次放行与操作说明的呈现（S5）：
 *
 * - 请求带 `userOnce`：有单次说明那一段；判据只看这个字段，不看候选个数。
 * - 候选不超过一个：没有「更改范围」展开；没有拒绝候选：没有拒绝说明那一段。
 * - 请求带 `action`：有操作行，内容原样取自字段。
 * - 卡头标题：有类别按类别；没有类别取 `toolTitle`，再没有取工具名。
 * - 多候选的普通卡与改动前逐项相同。
 *
 * 只用中性夹具，断言数据属性、元素有无与字段来源，不断言文案和颜色。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PermissionRequest } from '@topos/core/protocol';
import {
  PERMISSION_CATEGORY_TITLES,
  approvalTitle,
} from '@/features/conversation/model/requests/approval-presentation.js';
import { ComposerPermissionAnswer } from '@/features/conversation/ui/requests/ComposerPermissionAnswer.js';

afterEach(cleanup);

const TOOL_NAME = 'fixture_tool_a';
const TOOL_TITLE = '示例工具甲';
const ACTION = '示例操作甲';

const ALLOW_ONCE = { id: 'allow-call', action: 'allow', scope: 'call' } as const;
const MANY = [
  ALLOW_ONCE,
  { id: 'allow-session', action: 'allow', scope: 'session' },
  { id: 'allow-workspace', action: 'allow', scope: 'workspace' },
  { id: 'deny-call', action: 'deny', scope: 'call' },
  { id: 'deny-workspace', action: 'deny', scope: 'workspace' },
] as const;

function requestOf(overrides: Partial<PermissionRequest> = {}): PermissionRequest {
  return {
    type: 'permission',
    violation: { kind: 'tool.side-effect', tool: TOOL_NAME, effect: 'external' },
    callId: 'call-1',
    toolName: TOOL_NAME,
    approvalMode: 'autonomous',
    candidates: [ALLOW_ONCE],
    target: { kind: 'network', protocol: 'http', host: '127.0.0.1', port: 8080 },
    ...overrides,
  } as PermissionRequest;
}

function panel(request: PermissionRequest, onAction = vi.fn()) {
  const { container } = render(<ComposerPermissionAnswer request={request} onAction={onAction} />);
  return container.querySelector('[data-permission-panel]')!;
}

/** 面板里带这些标记的元素，按文档顺序取出各自的标记名。 */
const MARKERS = [
  'data-permission-header',
  'data-permission-scroll',
  'data-permission-summary',
  'data-approval-target',
  'data-approval-action',
  'data-approval-user-once',
  'data-scope-options',
  'data-candidate-range',
  'data-denial-behavior',
  'data-approval-details',
  'data-answer-confirm',
  'data-answer-reject',
  'data-answer-cancel',
] as const;

function markersOf(root: Element): string[] {
  const selector = MARKERS.map((marker) => `[${marker}]`).join(',');
  return [...root.querySelectorAll(selector)].map((node) =>
    MARKERS.find((marker) => node.hasAttribute(marker))!,
  );
}

describe('单次放行的卡', () => {
  it('只有一个「允许一次」候选且带 userOnce：没有范围展开与拒绝说明，有单次说明', () => {
    const root = panel(requestOf({ userOnce: true }));

    expect(root.querySelector('[data-scope-options]')).toBeNull();
    expect(root.querySelector('[data-denial-behavior]')).toBeNull();
    expect(root.querySelectorAll('[data-approval-user-once]')).toHaveLength(1);
    // 范围说明仍在：它说的是「允许一次」放行到什么份上。
    expect(root.querySelector('[data-candidate-range]')?.getAttribute('data-candidate-range')).toBe(
      ALLOW_ONCE.id,
    );
  });

  it('单次说明只看 userOnce：一个候选但不带它，没有单次说明', () => {
    const root = panel(requestOf());

    expect(root.querySelector('[data-approval-user-once]')).toBeNull();
    expect(root.querySelector('[data-scope-options]')).toBeNull();
  });

  it('单次说明只看 userOnce：多个候选但带它，仍有单次说明，范围展开与拒绝说明照常', () => {
    const root = panel(requestOf({ userOnce: true, candidates: MANY }));

    expect(root.querySelectorAll('[data-approval-user-once]')).toHaveLength(1);
    expect(root.querySelectorAll('[data-scope-options]')).toHaveLength(1);
    expect(root.querySelectorAll('[data-denial-behavior]')).toHaveLength(1);
  });

  it('有拒绝候选但只有一个候选：没有范围展开，拒绝说明仍在', () => {
    const root = panel(requestOf({ candidates: [MANY[3]] }));

    expect(root.querySelector('[data-scope-options]')).toBeNull();
    expect(root.querySelectorAll('[data-denial-behavior]')).toHaveLength(1);
  });

  it('两个动作：确认作答唯一候选，取消审批作答取消', () => {
    const onAction = vi.fn();
    const root = panel(requestOf({ userOnce: true }), onAction);
    const buttons = [...root.querySelectorAll('footer button')] as HTMLButtonElement[];

    expect(markersOf(root.querySelector('footer')!)).toEqual([
      'data-answer-confirm',
      'data-answer-cancel',
    ]);
    buttons[0]!.click();
    buttons[1]!.click();
    expect(onAction.mock.calls).toEqual([
      [{ kind: 'candidate', candidateId: ALLOW_ONCE.id }],
      [{ kind: 'cancel' }],
    ]);
  });
});

describe('操作行', () => {
  it('请求带 action：有一行操作说明，内容取自字段', () => {
    const root = panel(requestOf({ action: ACTION, userOnce: true }));
    const rows = root.querySelectorAll('[data-approval-action]');

    expect(rows).toHaveLength(1);
    expect(rows[0]!.textContent).toContain(ACTION);
  });

  it('请求不带 action：没有操作行', () => {
    const root = panel(requestOf({ userOnce: true }));

    expect(root.querySelector('[data-approval-action]')).toBeNull();
  });

  it('命令类的卡带 action：操作行同样出现', () => {
    const root = panel({
      type: 'permission',
      callId: 'call-2',
      toolName: TOOL_NAME,
      action: ACTION,
      command: 'ls',
      violation: {
        kind: 'command.exact',
        shell: 'bash',
        command: 'ls',
        cwd: '/workspace/project',
        sandboxMode: 'workspace-write',
      },
      candidates: [ALLOW_ONCE],
    });

    expect(root.querySelectorAll('[data-approval-action]')).toHaveLength(1);
    expect(root.querySelectorAll('[data-approval-command]')).toHaveLength(1);
  });
});

describe('卡头标题', () => {
  it('没有类别、带 toolTitle：标题取展示名，不用工具名', () => {
    const request = requestOf({ toolTitle: TOOL_TITLE });
    const header = panel(request).querySelector('[data-permission-header]')!;

    expect(approvalTitle(request)).toBe(TOOL_TITLE);
    expect(header.textContent).toContain(TOOL_TITLE);
    expect(header.textContent).not.toContain(TOOL_NAME);
  });

  it('没有类别、不带 toolTitle：沿用工具名', () => {
    expect(approvalTitle(requestOf())).toBe(TOOL_NAME);
  });

  it('带类别：仍按类别，toolTitle 不参与', () => {
    const request = requestOf({ toolTitle: TOOL_TITLE, category: 'network' });
    const header = panel(request).querySelector('[data-permission-header]')!;

    expect(approvalTitle(request)).toBe(PERMISSION_CATEGORY_TITLES.network);
    expect(header.textContent).not.toContain(TOOL_TITLE);
  });
});

describe('多候选的普通卡', () => {
  it('不带 userOnce 与 action：各部位与改动前逐项相同', () => {
    const root = panel(requestOf({ candidates: MANY, approvalMode: 'standard' }));

    expect(markersOf(root)).toEqual([
      'data-permission-header',
      'data-permission-scroll',
      'data-permission-summary',
      'data-approval-target',
      'data-scope-options',
      'data-candidate-range',
      'data-denial-behavior',
      'data-approval-details',
      'data-answer-confirm',
      'data-answer-reject',
      'data-answer-cancel',
    ]);
    expect(root.querySelector('[data-candidate-range]')?.getAttribute('data-candidate-range')).toBe(
      ALLOW_ONCE.id,
    );
    expect(root.querySelector('[data-denial-behavior]')?.getAttribute('data-denial-behavior')).toBe(
      'once',
    );
  });
});
