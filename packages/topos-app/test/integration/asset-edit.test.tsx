/**
 * **在界面上看正文、改正文。**
 *
 * 宿主一直有 `skill.read` / `skill.write` / `expert.read` / `expert.write`，界面一个
 * 都没调过：点开一个技能看它写了什么都做不到，更别说改。
 *
 * 一条必须在界面上说清的语义：技能与专家是**三层叠加**的（包自带 → 用户级
 * `~/.topos/skills` → 工作区级），而 `write` **只写进工作区那一层**。也就是说编辑一份
 * 内置技能 = 在当前工作区里建一份同名的覆盖它。不说清的话，用户以为自己改的是
 * 全局那份，换个工作区回头发现改动"没了"。
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ConnectorsPane } from '@/app/composition/AppPanes.js';
import { readAsset, writeAsset } from '@/features/skill-catalog/data/asset-commands.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

afterEach(() => {
  cleanup();
});

function fakeBridge(rows: Readonly<Record<string, unknown>>): HostBridge & {
  readonly calls: Array<{ method: string; params?: Record<string, unknown> }>;
} {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = [];
  return {
    calls,
    call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
      calls.push(params === undefined ? { method } : { method, params });
      if (method === 'plugin.list') {
        return [{ id: 'fixture-skill', controls: ['skill.read', 'skill.write'] }];
      }
      const target =
        method === 'plugin.call' && typeof params?.method === 'string' ? params.method : method;
      const reply = rows[target];
      if (reply instanceof Error) {
        throw reply;
      }
      return reply ?? {};
    }),
    attach: vi.fn(),
    detach: vi.fn(),
  } as never;
}

describe('资产正文的读写（取数一侧）', () => {
  it('读技能走插件控制面，读专家仍走宿主资产 RPC', async () => {
    const bridge = fakeBridge({
      'skill.read': { name: 'research', body: '# 技能' },
      'expert.read': { name: 'researcher', body: '# 专家' },
    });

    await readAsset(bridge, 'skill', 'research', 'w1');
    await readAsset(bridge, 'expert', 'researcher', 'w1');

    expect(bridge.calls).toEqual([
      { method: 'plugin.list' },
      {
        method: 'plugin.call',
        params: {
          pluginId: 'fixture-skill',
          method: 'skill.read',
          params: { name: 'research', workspaceId: 'w1' },
        },
      },
      { method: 'expert.read', params: { name: 'researcher', workspaceId: 'w1' } },
    ]);
  });

  it('读回来的是正文本身', async () => {
    const bridge = fakeBridge({ 'skill.read': { name: 'research', body: '# 技能' } });

    const body = await readAsset(bridge, 'skill', 'research', 'w1');

    expect(body).toBe('# 技能');
  });

  it('读不到时给不出正文，而不是一个空串', async () => {
    const bridge = fakeBridge({ 'skill.read': new Error('资产不存在') });

    const body = await readAsset(bridge, 'skill', '没有的', 'w1');

    expect(body).toBeUndefined();
  });

  it('写入带上工作区标识——它只落在工作区那一层', async () => {
    const bridge = fakeBridge({ 'skill.write': { name: 'research' } });

    await writeAsset(bridge, 'skill', 'research', '# 新正文', 'w1');

    expect(bridge.calls).toEqual([
      { method: 'plugin.list' },
      {
        method: 'plugin.call',
        params: {
          pluginId: 'fixture-skill',
          method: 'skill.write',
          params: { name: 'research', body: '# 新正文', workspaceId: 'w1' },
        },
      },
    ]);
  });

  it('没有工作区标识时不带这个字段——由宿主用它选中的那个', async () => {
    const bridge = fakeBridge({ 'expert.write': { name: 'researcher' } });

    await writeAsset(bridge, 'expert', 'researcher', '# 新正文', '');

    expect(bridge.calls[0]?.params).toEqual({ name: 'researcher', body: '# 新正文' });
  });

  it('写失败时如实说没写成', async () => {
    const bridge = fakeBridge({ 'skill.write': new Error('写不进去') });

    const ok = await writeAsset(bridge, 'skill', 'research', '# 新正文', 'w1');

    expect(ok).toBe(false);
  });
});

describe('连接器页上的资产编辑', () => {
  it('点一份技能去读它的正文', async () => {
    const user = userEvent.setup();
    const read = vi.fn(async () => '# 原正文');
    render(
      <ConnectorsPane
        skills={[{ name: 'research', origin: 'workspace', removable: true }]}
        onReadAsset={read}
        onWriteAsset={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('tab', { name: '技能' }));
    await user.click(document.querySelector('[data-skill-detail="research"]')!);

    expect(read.mock.calls).toEqual([['skill', 'research']]);
  });

  it('可打开的技能卡片具备按钮语义，并可用键盘打开', async () => {
    const user = userEvent.setup();
    const read = vi.fn(async () => '# 原正文');
    render(
      <ConnectorsPane
        skills={[{ name: 'research', origin: 'workspace', removable: true }]}
        onReadAsset={read}
        onWriteAsset={vi.fn()}
      />,
    );

    const card = document.querySelector('[data-skill-detail="research"]') as HTMLElement;
    expect(card instanceof HTMLButtonElement).toBe(true);
    expect(card.tabIndex).toBe(0);

    card.focus();
    await user.keyboard('{Enter}');
    expect(read.mock.calls).toEqual([['skill', 'research']]);
  });

  it('读回来的正文默认渲染 markdown，切到源码才进编辑框', async () => {
    const user = userEvent.setup();
    render(
      <ConnectorsPane
        skills={[{ name: 'research', origin: 'workspace', removable: true }]}
        onReadAsset={async () => '### 技能描述\n- bash'}
        onWriteAsset={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('tab', { name: '技能' }));
    await user.click(document.querySelector('[data-skill-detail="research"]')!);

    expect(document.querySelector('[data-asset-preview="markdown"]')).not.toBeNull();
    expect(document.querySelector('[data-asset-preview="markdown"] [data-md]')).not.toBeNull();
    expect(document.querySelector('[data-asset-body]')).toBeNull();

    await user.click(document.querySelector('[data-asset-mode="source"]')!);
    await waitFor(() => {
      expect(document.querySelector('[data-asset-body]')?.getAttribute('contenteditable')).toBe(
        'true',
      );
    });
    expect(document.querySelector('[data-asset-source]')?.getAttribute('data-asset-source')).toBe(
      '### 技能描述\n- bash',
    );
  });

  /*
   * **写入落在工作区层这件事得在界面上说出来。** 读到的可能是包自带或用户级那一份，
   * 而保存只会在工作区里建一份同名的覆盖它——不说的话用户以为改的是全局那份。
   */
  it('编辑器上标明写入落在工作区那一层', async () => {
    const user = userEvent.setup();
    render(
      <ConnectorsPane
        skills={[{ name: 'research', origin: 'workspace', removable: true }]}
        onReadAsset={async () => '# 原正文'}
        onWriteAsset={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('tab', { name: '技能' }));
    await user.click(document.querySelector('[data-skill-detail="research"]')!);

    expect(
      document
        .querySelector('[data-asset-editor="research"]')
        ?.getAttribute('data-asset-write-scope'),
    ).toBe('workspace');
  });

  it('保存把改过的正文交出去', async () => {
    const user = userEvent.setup();
    const write = vi.fn(async () => true);
    render(
      <ConnectorsPane
        skills={[{ name: 'research', origin: 'workspace', removable: true }]}
        onReadAsset={async () => '原正文'}
        onWriteAsset={write}
      />,
    );

    await user.click(screen.getByRole('tab', { name: '技能' }));
    await user.click(document.querySelector('[data-skill-detail="research"]')!);
    await user.click(document.querySelector('[data-asset-mode="source"]')!);
    await waitFor(() => {
      expect(document.querySelector('[data-asset-body]')?.getAttribute('contenteditable')).toBe(
        'true',
      );
      expect(document.activeElement?.getAttribute('data-asset-body')).toBe('true');
    });
    await user.keyboard('改了');
    await user.click(document.querySelector('[data-asset-save="research"]')!);

    expect(write.mock.calls).toEqual([['skill', 'research', '原正文改了']]);
  });

  /*
   * 读不到正文却弹一个空编辑器是**会毁数据的**：用户点一下保存，那份资产就被
   * 一个空文件盖掉了。
   */
  it('正文读不到时不弹一个空编辑器', async () => {
    const user = userEvent.setup();
    render(
      <ConnectorsPane
        skills={[{ name: 'research', origin: 'workspace', removable: true }]}
        onReadAsset={async () => undefined}
        onWriteAsset={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('tab', { name: '技能' }));
    await user.click(document.querySelector('[data-skill-detail="research"]')!);

    expect(document.querySelector('[data-asset-editor]')).toBeNull();
  });

  it('工作流点开不再走连接器流程档——那一档已经撤了', async () => {
    const read = vi.fn(async () => 'name: 走查\n');
    render(<ConnectorsPane workflows={['走查']} onReadAsset={read} onWriteAsset={vi.fn()} />);
    expect(document.querySelector('[data-tab="workflows"]')).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });
});

it.each([{}, { origin: 'workspace' as const, removable: true as const, preset: true as const }])(
  '预制技能及未修改的历史副本只读，不再提供工作区保存入口 %j',
  async (metadata) => {
    const user = userEvent.setup();
    const write = vi.fn();
    render(
      <ConnectorsPane
        skills={[{ name: 'research', ...metadata }]}
        onReadAsset={async () => '# 原正文'}
        onWriteAsset={write}
      />,
    );
    await user.click(screen.getByRole('tab', { name: '技能' }));
    await user.click(document.querySelector('[data-skill-detail="research"]')!);
    expect(document.querySelector('[data-asset-save]')).toBeNull();
    await user.click(document.querySelector('[data-asset-mode="source"]')!);
    await waitFor(() =>
      expect(document.querySelector('[data-asset-body]')?.getAttribute('contenteditable')).toBe(
        'false',
      ),
    );
    expect(write).not.toHaveBeenCalled();
  },
);
