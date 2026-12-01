/**
 * P3-B / R01：执行方发起的审批卡在卡头标出请求方（品牌图标 + 名称），按请求类别取标题，
 * 动作只有「允许一次」与「取消审批」；平台主循环发起的审批卡不受影响。
 *
 * 只用中性夹具：示例执行方与不透明种子。断言数据属性、元素有无与字段来源，不断言文案和颜色。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PermissionCategory, PermissionRequest } from '@topos/core/protocol';
import { BrandIconProvider } from '@topos/ui/shared/ui/BrandIcon.js';
import {
  PERMISSION_CATEGORY_TITLES,
  approvalTitle,
} from '@/features/conversation/model/requests/approval-presentation.js';
import { ComposerPermissionAnswer } from '@/features/conversation/ui/requests/ComposerPermissionAnswer.js';

afterEach(cleanup);

const ICON = 'data:image/svg+xml;base64,PHN2Zy8+';
const ICONS = new Map([['seed-a', { src: ICON }]]);
const TOOL_NAME = 'fixture-tool-name';

function requestOf(overrides: Partial<PermissionRequest> = {}): PermissionRequest {
  return {
    type: 'permission',
    violation: { kind: 'network.egress', host: 'localhost' },
    callId: 'native-1',
    toolName: TOOL_NAME,
    approvalMode: 'standard',
    candidates: [{ id: 'allow-call', action: 'allow', scope: 'call' }],
    ...overrides,
  } as PermissionRequest;
}

const REQUESTER = { name: '示例执行方甲', product: 'seed-a', pluginId: '@fixture/a' };

function card(request: PermissionRequest, onAction = vi.fn()) {
  return render(
    <BrandIconProvider icons={ICONS}>
      <ComposerPermissionAnswer request={request} onAction={onAction} />
    </BrandIconProvider>,
  );
}

describe('卡头请求方标记（R01）', () => {
  it('有声明的品牌图标：标记在卡头内，含图标与名称', () => {
    const { container } = card(requestOf({ requester: REQUESTER, category: 'network' }));
    const header = container.querySelector('[data-permission-header]')!;
    const mark = header.querySelector('[data-request-requester]');

    expect(mark).not.toBeNull();
    expect(mark!.getAttribute('data-request-requester')).toBe(REQUESTER.product);
    expect(mark!.querySelectorAll('[data-brand-icon]')).toHaveLength(1);
    expect(mark!.querySelector('[data-request-requester-name]')?.textContent).toBe(REQUESTER.name);
    // 插件标识由宿主盖章，只进审计，不上屏。
    expect(container.textContent).not.toContain(REQUESTER.pluginId);
  });

  it('品牌图标查不到：只显示名称，不放占位图形', () => {
    const { container } = card(
      requestOf({ requester: { ...REQUESTER, product: 'seed-missing' }, category: 'network' }),
    );
    const mark = container.querySelector('[data-request-requester]')!;

    expect(mark.querySelectorAll('img, svg')).toHaveLength(0);
    expect(mark.querySelector('[data-request-requester-name]')?.textContent).toBe(REQUESTER.name);
  });

  it('平台主循环发起的审批：没有请求方标记，标题仍取工具名', () => {
    const { container } = card(requestOf());
    const header = container.querySelector('[data-permission-header]')!;

    expect(header.querySelector('[data-request-requester]')).toBeNull();
    expect(header.hasAttribute('data-permission-category')).toBe(false);
    expect(header.textContent).toContain(TOOL_NAME);
  });
});

describe('按请求类别取标题', () => {
  it('五个类别各有一个不同的标题', () => {
    const titles = Object.values(PERMISSION_CATEGORY_TITLES);

    expect(Object.keys(PERMISSION_CATEGORY_TITLES).sort()).toEqual(
      ['command', 'command-input', 'file-write', 'network', 'tool'].sort(),
    );
    expect(new Set(titles).size).toBe(titles.length);
    expect(titles.every((title) => title.trim() !== '')).toBe(true);
  });

  it.each(Object.keys(PERMISSION_CATEGORY_TITLES) as PermissionCategory[])(
    '类别 %s：卡头标题来自类别，不用执行方给的工具名',
    (category) => {
      const request = requestOf({ requester: REQUESTER, category });
      const { container } = card(request);
      const header = container.querySelector('[data-permission-header]')!;

      expect(header.getAttribute('data-permission-category')).toBe(category);
      expect(approvalTitle(request)).toBe(PERMISSION_CATEGORY_TITLES[category]);
      expect(header.textContent).toContain(PERMISSION_CATEGORY_TITLES[category]);
      expect(header.textContent).not.toContain(TOOL_NAME);
    },
  );
});

describe('动作只有允许一次与取消审批', () => {
  it('候选只有允许本次：确认与取消两个动作，没有拒绝本次', () => {
    const onAction = vi.fn();
    const { container } = card(requestOf({ requester: REQUESTER, category: 'command' }), onAction);
    const buttons = [...container.querySelectorAll('footer button')];

    expect(buttons.map((button) => button.hasAttribute('data-answer-confirm'))).toEqual([
      true,
      false,
    ]);
    expect(buttons[1]?.hasAttribute('data-answer-cancel')).toBe(true);
    expect(container.querySelector('[data-answer-reject]')).toBeNull();

    (buttons[0] as HTMLButtonElement).click();
    (buttons[1] as HTMLButtonElement).click();
    expect(onAction.mock.calls).toEqual([
      [{ kind: 'candidate', candidateId: 'allow-call' }],
      [{ kind: 'cancel' }],
    ]);
  });
});
