/**
 * P1-c：模型菜单里的整会话引擎行（M01）、触发器引擎图标（M02）与输入区接线。
 * 中性夹具：示例插件甲、示例引擎甲、示例来源甲；断言数据属性与选择身份，不断言文案与颜色。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { BrandIconProvider } from '@topos/ui/shared/ui/BrandIcon.js';
import { ComposerModel } from '@/features/models/ui/ComposerModel.js';
import {
  ModelRuntimeProvider,
  TaskModelScope,
  useTaskModelChoice,
} from '@/features/models/application/task-model-choice.js';
import { ComposerDock } from '@/features/conversation/ui/composer/ComposerDock.js';
import {
  draftAnswerOf,
  useComposerAddress,
} from '@/features/conversation/ui/composer/composer-address.js';
import { initialState } from '@/app/composition/app-state.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { ListedModel } from '@/platform/host/contracts/model-listings.js';
import type { UiSession } from '@/features/conversation/model/session.js';

afterEach(cleanup);

const OWNER = '示例插件甲';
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
  // 与主模型连接同名：两类行靠引擎标识区分，组不合并。
  displayName: '示例模型一',
  engineTitle: '示例引擎甲',
  brandIcon: 'seed-a',
  sourceId: 'source-a',
  sourceTitle: '示例来源甲',
  ready: true,
  permissionLevels: ['ask-outside'],
};
const engineSelection = { kind: 'engine', owner: OWNER, engineId: 'engine-a', ref: 'model-1' };
const icon = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg"/>')}`;
const icons = new Map([['seed-a', { src: icon }]]);

function bridgeWith(engines: unknown = { models: [row] }) {
  const call = vi.fn(async (method: string) => {
    if (method === 'session.engines.list') {
      return engines;
    }
    return method === 'model.presentation.get'
      ? { revision: 1, grouping: 'provider', sourceOrder: [], hiddenProfileIds: [], groups: [] }
      : {};
  });
  const bridge: HostBridge = {
    call,
    attach: () => undefined,
    subscribe: () => () => undefined,
    close: () => undefined,
    closed: Promise.resolve(),
  };
  return { bridge, call };
}

function Picker({ sessionId }: { sessionId: string }) {
  const scope = useTaskModelChoice('w', sessionId);
  return (
    <TaskModelScope value={scope}>
      <ComposerModel
        models={[model]}
        currentModelId="p"
        onSelect={() => {
          throw new Error('引擎行不得改主模型默认档案');
        }}
        onConfigure={() => undefined}
      />
      <output data-probe-selection>{JSON.stringify(scope.selection ?? null)}</output>
    </TaskModelScope>
  );
}

function withRuntime(bridge: HostBridge, children: ReactNode) {
  return (
    <ModelRuntimeProvider bridge={bridge}>
      <BrandIconProvider icons={icons}>{children}</BrandIconProvider>
    </ModelRuntimeProvider>
  );
}

async function openMenu() {
  const user = userEvent.setup();
  await user.click(document.querySelector('[data-composer-model]')!);
  const option = await waitFor(() => {
    const node = document.querySelector<HTMLElement>('[data-engine-option="model-1"]');
    expect(node).not.toBeNull();
    return node!;
  });
  return { user, option };
}

describe('模型菜单的引擎行', () => {
  it('引擎行与主模型行同一种结构、不挂引擎标识，按来源单独成组，不与同名连接组合并', async () => {
    const { bridge, call } = bridgeWith();
    render(withRuntime(bridge, <Picker sessionId="s" />));
    const { option } = await openMenu();
    expect(call).toHaveBeenCalledWith('session.engines.list', { workspaceId: 'w' });
    // 未选中的引擎行只有名字与能力一格，没有图标或另一格标识——和主模型行一样。
    const modelRow = document.querySelector('[data-model-option="p"]')!;
    expect(option.children).toHaveLength(1);
    expect(option.firstElementChild?.children.length).toBe(
      modelRow.firstElementChild?.children.length,
    );
    expect(option.querySelector('img, svg, [data-brand-icon]')).toBeNull();
    expect(
      option.closest('[data-engine-source-group]')?.getAttribute('data-engine-source-group'),
    ).toBe('source-a');
    const channel = document.querySelector('[data-model-channel-group="c"]');
    expect(channel).not.toBeNull();
    expect(channel?.querySelector('[data-engine-option]')).toBeNull();
    expect(channel?.querySelector('[data-model-option="p"]')).not.toBeNull();
  });

  it('选中引擎行写 engine 选择，不改主模型默认；触发器换成引擎图标并可读出引擎名', async () => {
    const { bridge, call } = bridgeWith();
    render(withRuntime(bridge, <Picker sessionId="s" />));
    const { user, option } = await openMenu();
    await user.click(option);
    expect(JSON.parse(document.querySelector('[data-probe-selection]')!.textContent!)).toEqual(
      engineSelection,
    );
    expect(call.mock.calls.some(([method]) => method === 'model.select')).toBe(false);
    const trigger = document.querySelector('[data-composer-model]')!;
    expect(trigger.getAttribute('data-engine-selected')).toBe('engine-a');
    const mark = trigger.querySelector('[data-engine-trigger]');
    expect(mark?.getAttribute('aria-label')).toBe(row.engineTitle);
    expect(mark?.querySelector('img[data-brand-icon]')).not.toBeNull();
    // 主模型行不再被标成选中。
    await user.click(trigger);
    await waitFor(() => expect(document.querySelector('[data-model-option="p"]')).not.toBeNull());
    expect(document.querySelector('[data-model-option="p"]')?.getAttribute('aria-pressed')).toBe(
      'false',
    );
    expect(
      document.querySelector('[data-engine-option="model-1"]')?.getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('键盘上下键能到达引擎行', async () => {
    const { bridge } = bridgeWith();
    render(withRuntime(bridge, <Picker sessionId="s" />));
    const { user } = await openMenu();
    document.querySelector<HTMLElement>('[data-model-option="p"]')!.focus();
    let reached = false;
    for (let step = 0; step < 6 && !reached; step += 1) {
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
      reached = document.activeElement?.hasAttribute('data-engine-option') === true;
    }
    expect(reached).toBe(true);
    await user.keyboard('{Enter}');
    expect(JSON.parse(document.querySelector('[data-probe-selection]')!.textContent!)).toEqual(
      engineSelection,
    );
  });
});

const binding = { ...engineSelection, label: row.engineTitle, permission: 'ask-outside' } as const;
function session(presentation?: UiSession['presentation']): UiSession {
  return {
    sessionId: 's1',
    workspaceId: 'w',
    phase: 'idle',
    pendingRequests: [],
    ...(presentation === undefined ? {} : { presentation }),
  };
}
// 插件读草稿是在某一刻问一次，不是在渲染时：探针只记下地址，断言时再问。
let lastAddress: ReturnType<typeof useComposerAddress> | undefined;
const answer = () => (lastAddress === undefined ? undefined : draftAnswerOf(lastAddress, OWNER));
function AddressProbe() {
  lastAddress = useComposerAddress();
  return null;
}

function dock(bridge: HostBridge, overrides: Partial<Parameters<typeof ComposerDock>[0]> = {}) {
  const props: Parameters<typeof ComposerDock>[0] = {
    state: { ...initialState(), workspaceId: 'w', currentSessionId: 's1' },
    dispatch: vi.fn(),
    placement: 'transcript',
    workspaces: [{ id: 'w', name: '工作区' }],
    files: [],
    models: [model],
    currentModelId: 'p',
    current: session(),
    lastError: '',
    onSend: vi.fn(),
    onStop: vi.fn(),
    onAnswer: vi.fn(),
    onSelectWorkspace: vi.fn(),
    onCreateWorkspace: vi.fn(),
    onSelectModel: vi.fn(),
    thinking: { value: undefined, onChange: vi.fn() },
    addonsBottom: <AddressProbe />,
    ...overrides,
  };
  return { props, view: render(withRuntime(bridge, <ComposerDock {...props} />)) };
}

describe('输入区接线', () => {
  it('模型优先绑定的会话不收起模型与权限控件，并按绑定恢复选择', async () => {
    const { bridge } = bridgeWith();
    dock(bridge, { holderId: OWNER, current: session({ engineBinding: binding }) });
    await waitFor(() =>
      expect(
        document.querySelector('[data-composer-model]')?.getAttribute('data-engine-selected'),
      ).toBe('engine-a'),
    );
    expect(document.querySelector('[data-permission-pick]')).not.toBeNull();
    expect(answer()).toMatchObject({
      addressed: true,
      modelMenu: true,
      engine: { engineId: 'engine-a', ref: 'model-1' },
    });
    // 权限菜单要的两样：行上可用档位、绑定记下的档位。
    expect(lastAddress?.engine).toMatchObject({
      permissionLevels: row.permissionLevels,
      permission: binding.permission,
    });
  });

  it('只有归属、没有绑定的会话照旧收起', () => {
    const { bridge } = bridgeWith();
    dock(bridge, { holderId: OWNER });
    expect(document.querySelector('[data-composer-model]')).toBeNull();
    expect(document.querySelector('[data-permission-pick]')).toBeNull();
    expect(answer()).toMatchObject({ addressed: true, modelMenu: false, engine: null });
  });

  it('空会话里选引擎行留在原会话，发送带 engine 选择', async () => {
    const { bridge } = bridgeWith();
    const onStartWithModel = vi.fn(async () => true);
    const { props } = dock(bridge, { onStartWithModel });
    const { user, option } = await openMenu();
    await user.click(option);
    expect(onStartWithModel).not.toHaveBeenCalled();
    expect(answer()).toMatchObject({ addressed: true, engine: { ref: 'model-1' } });
    await user.type(document.querySelector<HTMLElement>('[data-composer-input]')!, '第一句');
    await user.click(document.querySelector('[data-composer-send="send"]')!);
    expect(props.onSend).toHaveBeenCalledWith(
      expect.objectContaining({ text: '第一句', modelSelection: engineSelection }),
    );
  });

  it('引擎行自报思考档名：工具条摆同一个思考档位控件，选中的档名随引擎选择发出', async () => {
    const { bridge } = bridgeWith({
      models: [{ ...row, capabilities: { thinking: true, thinkingLevels: ['low', 'xhigh'] } }],
    });
    const { props } = dock(bridge);
    const { user, option } = await openMenu();
    await user.click(option);
    const pick = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-thinking-pick]');
      expect(found).not.toBeNull();
      return found!;
    });
    await user.click(pick);
    await user.click(
      await waitFor(() => document.querySelector<HTMLElement>('[data-thinking-option="xhigh"]')!),
    );
    await user.type(document.querySelector<HTMLElement>('[data-composer-input]')!, '想深一点');
    await user.click(document.querySelector('[data-composer-send="send"]')!);
    expect(props.onSend).toHaveBeenCalledWith(
      expect.objectContaining({ modelSelection: { ...engineSelection, thinking: 'xhigh' } }),
    );
  });

  it('引擎行没报思考档名：不摆思考档位控件，发送不带档位', async () => {
    const { bridge } = bridgeWith();
    const { props } = dock(bridge);
    const { user, option } = await openMenu();
    await user.click(option);
    await waitFor(() =>
      expect(
        document.querySelector('[data-composer-model]')?.getAttribute('data-engine-selected'),
      ).toBe('engine-a'),
    );
    expect(document.querySelector('[data-thinking-pick]')).toBeNull();
    await user.type(document.querySelector<HTMLElement>('[data-composer-input]')!, '照常');
    await user.click(document.querySelector('[data-composer-send="send"]')!);
    expect(props.onSend).toHaveBeenCalledWith(
      expect.objectContaining({ modelSelection: engineSelection }),
    );
  });

  it('已有对话、无归属的会话里选引擎行：按轮执行留在原会话，草稿不动，发送带 engine 选择', async () => {
    const { bridge } = bridgeWith();
    const onStartWithModel = vi.fn(async () => true);
    const { props } = dock(bridge, { onStartWithModel, inputHistory: ['之前的一句'] });
    const user = userEvent.setup();
    await user.type(document.querySelector<HTMLElement>('[data-composer-input]')!, '这一句');
    const { option } = await openMenu();
    await user.click(option);
    expect(onStartWithModel).not.toHaveBeenCalled();
    expect((document.querySelector('input[name="text"]') as HTMLInputElement).value).toBe('这一句');
    expect(
      document.querySelector('[data-composer-model]')?.getAttribute('data-engine-selected'),
    ).toBe('engine-a');
    await user.click(document.querySelector('[data-composer-send="send"]')!);
    expect(props.onSend).toHaveBeenCalledWith(
      expect.objectContaining({ text: '这一句', modelSelection: engineSelection }),
    );
  });

  /** 旧的整会话持有引擎会话（有归属事实、绑定归同一插件）里换主模型行。 */
  async function switchHeldToModel(onStartWithModel: ReturnType<typeof vi.fn>, draft: string) {
    const { bridge } = bridgeWith();
    dock(bridge, {
      onStartWithModel,
      holderId: OWNER,
      current: session({ engineBinding: binding }),
    });
    const user = userEvent.setup();
    await user.type(document.querySelector<HTMLElement>('[data-composer-input]')!, draft);
    await openMenu();
    await user.click(document.querySelector('[data-model-option="p"]')!);
  }

  it('旧的持有引擎会话里换主模型：另开会话并带过输入', async () => {
    const onStartWithModel = vi.fn(async () => true);
    await switchHeldToModel(onStartWithModel, '待带过的输入');
    expect(onStartWithModel).toHaveBeenCalledWith(expect.anything(), '待带过的输入');
    expect((document.querySelector('input[name="text"]') as HTMLInputElement).value).toBe('');
  });

  it('另开会话没成（被取消或失败）时把草稿放回原处', async () => {
    const onStartWithModel = vi.fn(async () => false);
    await switchHeldToModel(onStartWithModel, '保留的输入');
    expect(onStartWithModel).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect((document.querySelector('input[name="text"]') as HTMLInputElement).value).toBe(
        '保留的输入',
      ),
    );
  });
});
