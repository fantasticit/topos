/**
 * P1-f / P1-g 的平台一侧（中性夹具：示例插件甲 / 乙、示例引擎甲）：
 *
 * - 恢复态禁用发送、保留草稿：输入框扩展经 `composer.holdSend` 请平台暂停发送；只有这一句交给的
 *   那个插件说了才算，扩展卸下即放开；
 * - 「选择其他模型」在引擎会话里能打开模型菜单；
 * - 模型优先持有的会话不画 `held` 那一类扩展，召唤 / 同伴持有的会话照旧；
 * - 收件人型 @ 机制已删：草稿答复不再有收件人这一格。
 *
 * 断言只看数据属性、`disabled` 与调用参数，不看文案与颜色。
 */
import { act, cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { initialState } from '@/app/composition/app-state.js';
import { useComposerPort } from '@/app/composition/plugin-composer-port.js';
import {
  isHostingRequest,
  performHostingRequest,
  type SurfaceComposerPort,
} from '@/app/routing/plugin-surface-hosting.js';
import { addonVisible, draftAnswerOf } from '@/features/conversation/index.js';
import type { UiSession } from '@/features/conversation/model/session.js';
import { ComposerDock } from '@/features/conversation/ui/composer/ComposerDock.js';
import { ModelRuntimeProvider } from '@/features/models/application/task-model-choice.js';
import type { ListedModel } from '@/platform/host/contracts/model-listings.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

afterEach(cleanup);

const OWNER = '示例插件甲';
const OTHER = '示例插件乙';
const model: ListedModel = {
  id: 'p',
  channelId: 'c',
  channelDisplayName: '示例来源甲',
  displayName: '示例模型一',
  remoteModelId: 'remote',
  purpose: 'chat',
  inputModalities: ['text'],
  outputModalities: ['text'],
  defaults: { purpose: 'chat' },
  available: true,
  references: [],
};
const row = {
  owner: OWNER,
  engineId: 'engine-a',
  ref: 'model-1',
  displayName: '示例模型一',
  engineTitle: '示例引擎甲',
  brandIcon: 'seed-a',
  sourceId: 'source-a',
  sourceTitle: '示例来源甲',
  ready: true,
  permissionLevels: ['ask-outside'],
};
const binding = {
  kind: 'engine',
  owner: OWNER,
  engineId: 'engine-a',
  ref: 'model-1',
  label: '示例引擎甲',
  permission: 'ask-outside',
} as const;

function bridge(): HostBridge {
  return {
    call: vi.fn(async (method: string) => {
      if (method === 'session.engines.list') {
        return { models: [row] };
      }
      return method === 'model.presentation.get'
        ? { revision: 1, grouping: 'provider', sourceOrder: [], hiddenProfileIds: [], groups: [] }
        : {};
    }),
    attach: () => undefined,
    subscribe: () => () => undefined,
    close: () => undefined,
    closed: Promise.resolve(),
  };
}

function session(presentation?: UiSession['presentation']): UiSession {
  return {
    sessionId: 's1',
    workspaceId: 'w',
    phase: 'idle',
    pendingRequests: [],
    ...(presentation === undefined ? {} : { presentation }),
  };
}

const ports = new Map<string, SurfaceComposerPort>();
/** 一块输入框扩展：按所属插件取平台绑好的口子（与真实扩展同一个钩子）。 */
function AddonProbe(props: { readonly pluginId: string }) {
  ports.set(props.pluginId, useComposerPort(props.pluginId));
  return null;
}

function dock(addons: ReactNode, overrides: Partial<Parameters<typeof ComposerDock>[0]> = {}) {
  const props: Parameters<typeof ComposerDock>[0] = {
    state: { ...initialState(), workspaceId: 'w', currentSessionId: 's1' },
    dispatch: vi.fn(),
    placement: 'transcript',
    workspaces: [{ id: 'w', name: '工作区' }],
    files: [],
    models: [model],
    currentModelId: 'p',
    current: session({ engineBinding: binding }),
    holderId: OWNER,
    lastError: '',
    onSend: vi.fn(),
    onStop: vi.fn(),
    onAnswer: vi.fn(),
    onSelectWorkspace: vi.fn(),
    onCreateWorkspace: vi.fn(),
    onSelectModel: vi.fn(),
    thinking: { value: undefined, onChange: vi.fn() },
    addonsBottom: addons,
    ...overrides,
  };
  const view = render(
    <ModelRuntimeProvider bridge={bridge()}>
      <ComposerDock {...props} />
    </ModelRuntimeProvider>,
  );
  return { props, view };
}

const sendButton = () => document.querySelector<HTMLButtonElement>('[data-composer-send]')!;
const locked = () => document.querySelector('[data-composer-lock="send"]') !== null;

async function typeDraft(text: string) {
  const user = userEvent.setup();
  await user.type(document.querySelector<HTMLElement>('[data-composer-input]')!, text);
  return user;
}

describe('恢复态禁用发送、保留草稿', () => {
  it('这一句交给的插件请求暂停发送：发送按钮禁用、草稿保留；放开后可发送', async () => {
    const { props } = dock(<AddonProbe pluginId={OWNER} />);
    await waitFor(() =>
      expect(
        document.querySelector('[data-composer-model]')?.getAttribute('data-engine-selected'),
      ).toBe('engine-a'),
    );
    const user = await typeDraft('保留的一句');
    act(() => {
      ports.get(OWNER)!.holdSend!(true);
    });
    await waitFor(() => expect(locked()).toBe(true));
    expect(sendButton().disabled).toBe(true);
    await user.keyboard('{Enter}');
    expect(props.onSend).not.toHaveBeenCalled();
    expect((document.querySelector('input[name="text"]') as HTMLInputElement).value).toBe(
      '保留的一句',
    );
    act(() => {
      ports.get(OWNER)!.holdSend!(false);
    });
    await waitFor(() => expect(locked()).toBe(false));
    expect(sendButton().disabled).toBe(false);
  });

  it('别的插件请求暂停发送不作数', async () => {
    dock(
      <>
        <AddonProbe pluginId={OWNER} />
        <AddonProbe pluginId={OTHER} />
      </>,
    );
    await typeDraft('一句');
    act(() => {
      ports.get(OTHER)!.holdSend!(true);
    });
    expect(locked()).toBe(false);
    expect(sendButton().disabled).toBe(false);
  });

  it('请求暂停的扩展卸下即放开', async () => {
    const view = dock(<AddonProbe pluginId={OWNER} />);
    await typeDraft('一句');
    act(() => {
      ports.get(OWNER)!.holdSend!(true);
    });
    await waitFor(() => expect(locked()).toBe(true));
    view.view.rerender(
      <ModelRuntimeProvider bridge={bridge()}>
        <ComposerDock {...view.props} addonsBottom={null} />
      </ModelRuntimeProvider>,
    );
    await waitFor(() => expect(locked()).toBe(false));
  });

  it('承载请求把 composer.holdSend 交给调用方的口子', async () => {
    const request = { capability: 'composer.holdSend', input: { held: true } } as const;
    expect(isHostingRequest(request)).toBe(true);
    const holdSend = vi.fn(() => true);
    const composer = { draft: () => null, annotate: () => undefined, holdSend };
    await expect(performHostingRequest(OWNER, { composer }, request)).resolves.toEqual({
      accepted: true,
    });
    expect(holdSend).toHaveBeenCalledWith(true);
  });
});

describe('引擎会话里的「选择其他模型」', () => {
  it('插件请平台打开模型菜单：引擎会话里菜单挂着，打开成功', async () => {
    dock(<AddonProbe pluginId={OWNER} />);
    await waitFor(() =>
      expect(ports.get(OWNER)!.draft()).toMatchObject({
        modelMenu: true,
        engine: { ref: 'model-1' },
      }),
    );
    let opened = false;
    act(() => {
      opened = ports.get(OWNER)!.openModelMenu!();
    });
    expect(opened).toBe(true);
    await waitFor(() =>
      expect(document.querySelector('[data-composer-model]')?.getAttribute('aria-expanded')).toBe(
        'true',
      ),
    );
  });
});

describe('held 一类扩展与收件人', () => {
  const surface = { pluginId: OWNER, composerVisibility: 'held' };

  it('模型优先持有的会话不画 held 扩展；召唤 / 同伴持有的会话照旧画', () => {
    expect(addonVisible(surface, { holder: OWNER, engineHeld: true })).toBe(false);
    expect(addonVisible(surface, { holder: OWNER })).toBe(true);
    expect(addonVisible(surface, { holder: OTHER })).toBe(false);
  });

  it('草稿答复不再有收件人这一格', () => {
    const answer = draftAnswerOf({ annotate: () => undefined, holder: OWNER }, OWNER);
    expect(Object.keys(answer)).not.toContain('recipient');
    expect(answer).toMatchObject({ addressed: true, engine: null });
  });
});
