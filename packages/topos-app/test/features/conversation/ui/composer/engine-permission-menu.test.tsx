/**
 * P1-d：整会话执行引擎的权限菜单（四档）与输入框底栏的模式切换。
 *
 * 守住的不变量（只断言行为与数据属性，不断言文字与颜色）：
 * - 有引擎选择时底栏摆四档，行上没声明的档 `disabled`，点了也不换档；
 * - 「完全放行」第一下只举起确认，确认那一下才换档（沿用 S10 的二次确认）；
 * - 「自动」一行带说明格，其余三行没有；未举起确认时引擎菜单不摆总体说明；
 * - 没有引擎选择时底栏仍是原来的三档沙箱菜单，一处不变；
 * - 选中的档经状态钩子成为提交档位，引擎缺席时提交不带这一格。
 */
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionEnginePermission } from '@topos/plugin-contract';

import { withEnginePermission } from '@/features/conversation/model/composer/engine-permission.js';
import { ComposerEnginePermission } from '@/features/conversation/ui/composer/ComposerEnginePermission.js';
import { ComposerFooter } from '@/features/conversation/ui/composer/ComposerFooter.js';
import {
  ComposerEnginePermissionContext,
  useEngineComposerPermission,
} from '@/features/conversation/ui/composer/engine-permission-context.js';
import { SANDBOX_CHOICES } from '@/shared/lib/slash.js';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const option = (level: string) =>
  document.querySelector<HTMLButtonElement>(`[data-engine-permission-option="${level}"]`)!;

async function openMenu(levels?: readonly string[]) {
  const picked: string[] = [];
  render(
    <ComposerEnginePermission
      value="ask-outside"
      {...(levels === undefined ? {} : { levels: levels as never })}
      onChange={(level) => picked.push(level)}
    />,
  );
  const user = userEvent.setup();
  await user.click(document.querySelector('[data-permission-pick]')!);
  return { picked, user };
}

describe('引擎权限菜单', () => {
  it('四档按顺序摆出，未声明的档禁用且点了不换档', async () => {
    const { picked, user } = await openMenu(['ask-outside', 'native-auto', 'full']);
    const rows = [...document.querySelectorAll('[data-engine-permission-option]')];
    expect(rows.map((row) => row.getAttribute('data-engine-permission-option'))).toEqual([
      'read-only',
      'ask-outside',
      'native-auto',
      'full',
    ]);
    expect(rows.map((row) => (row as HTMLButtonElement).disabled)).toEqual([
      true,
      false,
      false,
      false,
    ]);
    await user.click(option('read-only'));
    expect(picked).toEqual([]);
  });

  it('受限档一点就换', async () => {
    const { picked, user } = await openMenu(['read-only', 'ask-outside', 'native-auto', 'full']);
    await user.click(option('native-auto'));
    expect([picked, document.querySelector('[data-engine-permission-confirm]')]).toEqual([
      ['native-auto'],
      null,
    ]);
  });

  it('完全放行第一下只举起确认，确认后才换档', async () => {
    const { picked, user } = await openMenu(['ask-outside', 'full']);
    await user.click(option('full'));
    expect([picked, document.querySelector('[data-engine-permission-confirm]') !== null]).toEqual([
      [],
      true,
    ]);
    await user.click(document.querySelector('[data-engine-permission-confirm]')!);
    expect(picked).toEqual(['full']);
    await waitFor(() => {
      expect(document.querySelector('[data-permission-menu]')).toBeNull();
    });
  });

  it('完全放行不在声明里时禁用，确认摆不出来', async () => {
    const { picked, user } = await openMenu(['ask-outside', 'native-auto']);
    await user.click(option('full'));
    expect([picked, document.querySelector('[data-engine-permission-confirm]')]).toEqual([
      [],
      null,
    ]);
  });

  it('只有自动一行带说明格；未举起确认时不摆总体说明，举起后才摆', async () => {
    const { user } = await openMenu(['ask-outside', 'native-auto', 'full']);
    const described = [...document.querySelectorAll('[data-engine-permission-hint]')].map((node) =>
      node
        .closest('[data-engine-permission-option]')
        ?.getAttribute('data-engine-permission-option'),
    );
    expect(described).toEqual(['native-auto']);
    expect(document.querySelector('[data-engine-permission-note]')).toBeNull();
    await user.click(option('full'));
    expect(document.querySelector('[data-engine-permission-note]')).not.toBeNull();
  });

  it('触发器标出当前档，危险档另有标记', () => {
    render(<ComposerEnginePermission value="full" levels={['full']} onChange={() => undefined} />);
    const pick = document.querySelector('[data-permission-pick]')!;
    expect([
      pick.getAttribute('data-engine-permission'),
      pick.getAttribute('data-permission-danger'),
    ]).toEqual(['full', 'true']);
  });
});

describe('输入框底栏按有无引擎选择切换', () => {
  const base = {
    workspaceId: 'w',
    workspaces: [{ id: 'w', name: '示例工作区' }],
    sandboxMode: 'workspace-write' as const,
  };

  it('没有引擎选择时仍是原来的三档沙箱菜单', async () => {
    render(<ComposerFooter {...base} dispatch={() => undefined} />);
    await userEvent.setup().click(document.querySelector('[data-permission-pick]')!);
    expect([
      [...document.querySelectorAll('[data-sandbox-option]')].map((node) =>
        node.getAttribute('data-sandbox-option'),
      ),
      document.querySelectorAll('[data-engine-permission-option]').length,
    ]).toEqual([[...SANDBOX_CHOICES], 0]);
  });

  it('有引擎选择时摆四档，选中的档交给状态而不是沙箱档', async () => {
    const dispatch = vi.fn();
    const onChange = vi.fn();
    render(
      <ComposerEnginePermissionContext.Provider
        value={{ value: 'ask-outside', levels: ['ask-outside', 'native-auto'], onChange }}
      >
        <ComposerFooter {...base} dispatch={dispatch} />
      </ComposerEnginePermissionContext.Provider>,
    );
    const user = userEvent.setup();
    await user.click(document.querySelector('[data-permission-pick]')!);
    expect(document.querySelectorAll('[data-sandbox-option]').length).toBe(0);
    await user.click(option('native-auto'));
    expect([onChange.mock.calls, dispatch.mock.calls]).toEqual([[['native-auto']], []]);
  });

  it('交给插件收件人时两种菜单都不摆', () => {
    render(
      <ComposerEnginePermissionContext.Provider
        value={{ value: 'ask-outside', levels: undefined, onChange: () => undefined }}
      >
        <ComposerFooter {...base} external dispatch={() => undefined} />
      </ComposerEnginePermissionContext.Provider>,
    );
    expect(document.querySelector('[data-permission-pick]')).toBeNull();
  });
});

describe('选中的档成为提交档位', () => {
  const engine = { owner: 'plugin-a', engineId: 'engine-a', ref: 'row-1' };

  it('没有引擎选择时没有提交档位，提交不带这一格', () => {
    const { result } = renderHook(() => useEngineComposerPermission(0, undefined));
    const payload = { workspaceId: 'w', sandboxMode: 'read-only' as const, text: 'x' };
    expect([
      result.current,
      Object.hasOwn(withEnginePermission(payload, result.current), 'permission'),
    ]).toEqual([undefined, false]);
  });

  it('缺省越界询问；改选后提交带改选的档；换作用域带入这款引擎上次选的受限档', () => {
    const levels = ['ask-outside', 'native-auto', 'full'] as const;
    const { result, rerender } = renderHook(
      ({ scope }) => useEngineComposerPermission(scope, { ...engine, permissionLevels: levels }),
      { initialProps: { scope: 0 } },
    );
    expect(result.current?.value).toBe('ask-outside');
    act(() => result.current?.onChange('native-auto'));
    const payload = { workspaceId: 'w', sandboxMode: 'read-only' as const, text: 'x' };
    expect(withEnginePermission(payload, result.current).permission).toBe('native-auto');
    rerender({ scope: 1 });
    expect(result.current?.value).toBe('native-auto');
  });

  it('「完全放行」不被记住：新作用域回到上一次的受限档', () => {
    const levels = ['ask-outside', 'native-auto', 'full'] as const;
    const { result, rerender } = renderHook(
      ({ scope }) => useEngineComposerPermission(scope, { ...engine, permissionLevels: levels }),
      { initialProps: { scope: 0 } },
    );
    act(() => result.current?.onChange('native-auto'));
    act(() => result.current?.onChange('full'));
    expect(result.current?.value).toBe('full');
    rerender({ scope: 1 });
    expect(result.current?.value).toBe('native-auto');
  });

  it('按引擎各记各的；会话绑定的档优先于记住的档', () => {
    const levels = ['read-only', 'ask-outside', 'native-auto'] as const;
    const first = renderHook(() =>
      useEngineComposerPermission(0, { ...engine, permissionLevels: levels }),
    );
    act(() => first.result.current?.onChange('read-only'));
    const other = renderHook(() =>
      useEngineComposerPermission(1, { ...engine, engineId: 'engine-b', permissionLevels: levels }),
    );
    expect(other.result.current?.value).toBe('ask-outside');
    const bound = renderHook(() =>
      useEngineComposerPermission(2, {
        ...engine,
        permission: 'native-auto',
        permissionLevels: levels,
      }),
    );
    expect(bound.result.current?.value).toBe('native-auto');
  });

  it('引擎行声明了新任务默认档：新作用域以它为起点，盖过记住的档；会话绑定的档仍优先', () => {
    const levels = ['read-only', 'ask-outside', 'native-auto', 'full'] as const;
    const first = renderHook(() =>
      useEngineComposerPermission(0, { ...engine, permissionLevels: levels }),
    );
    act(() => first.result.current?.onChange('read-only'));
    const declared = renderHook(() =>
      useEngineComposerPermission(1, {
        ...engine,
        permissionLevels: levels,
        defaultPermission: 'native-auto',
      }),
    );
    const unrestricted = renderHook(() =>
      useEngineComposerPermission(2, {
        ...engine,
        permissionLevels: levels,
        defaultPermission: 'full',
      }),
    );
    const bound = renderHook(() =>
      useEngineComposerPermission(3, {
        ...engine,
        permission: 'ask-outside',
        permissionLevels: levels,
        defaultPermission: 'native-auto',
      }),
    );
    expect([
      declared.result.current?.value,
      unrestricted.result.current?.value,
      bound.result.current?.value,
    ]).toEqual(['native-auto', 'full', 'ask-outside']);
  });

  it('会话已绑定某档时以它为起点', () => {
    const { result } = renderHook(() =>
      useEngineComposerPermission(0, {
        ...engine,
        permission: 'native-auto',
        permissionLevels: ['ask-outside', 'native-auto'],
      }),
    );
    expect(result.current?.value).toBe('native-auto');
  });

  it('换到不支持当前档的行时，提交档位跟着回到该行可用的档', () => {
    const { result, rerender } = renderHook(
      ({ levels }) => useEngineComposerPermission(0, { ...engine, permissionLevels: levels }),
      {
        initialProps: {
          levels: ['read-only', 'ask-outside'] as readonly SessionEnginePermission[],
        },
      },
    );
    act(() => result.current?.onChange('read-only'));
    rerender({ levels: ['ask-outside', 'native-auto', 'full'] });
    expect(result.current?.value).toBe('ask-outside');
  });
});
