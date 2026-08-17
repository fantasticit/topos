/**
 * **技能与专家的清单要带描述。**
 *
 * 模型那一侧早就看得见（`skillCatalogOf` 把「名字 —— 适用时机」填进系统提示词），
 * 界面上却只有一排 `research`、`reviewing` 这样的标识符：用户看不出每个是干什么的，
 * 只能靠猜或者去翻文件。
 *
 * 三条要守的：描述要一路传到界面；**没有描述的条目照常显示**（抠不出来不等于不存在）；
 * 老版本 sidecar 返回纯字符串数组时**退化成只有名字**，不能让整栏空掉或整页崩掉。
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ConnectorsPane } from '@/AppPanes.js';
import { assetsOf, loadWorkspaceAssets } from '@/host-commands.js';
import type { HostBridge } from '@/host-bridge.js';

afterEach(() => {
  cleanup();
});

function fakeBridge(rows: Readonly<Record<string, unknown>>): HostBridge {
  return {
    call: vi.fn(async (method: string) => rows[method] ?? []),
    attach: vi.fn(),
    detach: vi.fn(),
  } as never;
}

/** 某一类页签里渲染出来的条目：名字 + 描述。按类型限定，否则会把别的页签数进来。 */
function cardsOf(kind: string): Array<{ name: string; description?: string }> {
  return [...document.querySelectorAll(`[data-connector-kind="${kind}"]`)].map((one) => {
    const node = one as HTMLElement;
    const description = node.dataset.assetDescription;
    return description === undefined
      ? { name: node.dataset.assetId ?? '' }
      : { name: node.dataset.assetId ?? '', description };
  });
}

describe('资产清单的取数', () => {
  it('技能与专家的描述一路带回来', async () => {
    const bridge = fakeBridge({
      'skill.list': [{ name: 'research', description: '把一个模糊问题查清楚' }],
      'expert.list': [{ name: 'researcher', description: '调研员，只读不改' }],
    });

    const assets = await loadWorkspaceAssets(bridge, 'w1');

    expect(assets.skills).toEqual([{ name: 'research', description: '把一个模糊问题查清楚' }]);
    expect(assets.experts).toEqual([{ name: 'researcher', description: '调研员，只读不改' }]);
  });

  it('宿主没给描述时只留名字——那一条不该消失', async () => {
    const bridge = fakeBridge({ 'skill.list': [{ name: '手写的' }] });

    const assets = await loadWorkspaceAssets(bridge, 'w1');

    expect(assets.skills).toEqual([{ name: '手写的' }]);
  });

  /*
   * **老版本 sidecar 返回的是纯字符串数组。** 桌面端与宿主是两个进程、各自升级，
   * 不认那种形态的后果是技能栏整个空掉——用户以为技能都没了，而它们全在。
   */
  it('老形态（纯字符串数组）退化成只有名字，不是空表', async () => {
    const bridge = fakeBridge({ 'skill.list': ['research', 'reviewing'] });

    const assets = await loadWorkspaceAssets(bridge, 'w1');

    expect(assets.skills).toEqual([{ name: 'research' }, { name: 'reviewing' }]);
  });

  it('工作流仍是名字数组，不跟着改', async () => {
    const bridge = fakeBridge({ 'workflow.list': ['走查'] });

    const assets = await loadWorkspaceAssets(bridge, 'w1');

    expect(assets.workflows).toEqual(['走查']);
  });
});

describe('描述接到发射台条目上', () => {
  it('assetsOf 把描述带成 summary——技能菜单据此搜得到、看得见', () => {
    const listed = assetsOf(
      [{ name: 'research', description: '把一个模糊问题查清楚' }, { name: '手写的' }],
      [{ name: 'researcher', description: '调研员' }],
      'w1',
    );

    expect(listed).toEqual([
      { kind: 'skill', id: 'research', workspaceId: 'w1', summary: '把一个模糊问题查清楚' },
      { kind: 'skill', id: '手写的', workspaceId: 'w1' },
      { kind: 'expert', id: 'researcher', workspaceId: 'w1', summary: '调研员' },
    ]);
  });
});

describe('资产清单的展示', () => {
  it('技能卡片上带出描述', async () => {
    const user = userEvent.setup();
    render(<ConnectorsPane skills={[{ name: 'research', description: '把一个模糊问题查清楚' }]} />);

    await user.click(screen.getByRole('tab', { name: '技能' }));

    expect(cardsOf('skill')).toEqual([{ name: 'research', description: '把一个模糊问题查清楚' }]);
  });

  it('没有描述的条目照常显示，不因此被隐藏', async () => {
    const user = userEvent.setup();
    render(
      <ConnectorsPane skills={[{ name: '手写的' }, { name: 'research', description: '查' }]} />,
    );

    await user.click(screen.getByRole('tab', { name: '技能' }));

    expect(cardsOf('skill')).toEqual([{ name: '手写的' }, { name: 'research', description: '查' }]);
  });

  it('专家那一栏同样带描述', async () => {
    const user = userEvent.setup();
    render(<ConnectorsPane experts={[{ name: 'researcher', description: '调研员' }]} />);

    await user.click(screen.getByRole('tab', { name: '专家' }));

    expect(cardsOf('expert')).toEqual([{ name: 'researcher', description: '调研员' }]);
  });

  it('工作流那一栏只有名字，没有描述可带', async () => {
    const user = userEvent.setup();
    render(<ConnectorsPane workflows={['走查']} />);

    await user.click(screen.getByRole('tab', { name: '流程' }));

    expect(cardsOf('workflow')).toEqual([{ name: '走查' }]);
  });

  it('搜索按名字和描述收窄，没有描述的条目仍能靠名字命中', async () => {
    const user = userEvent.setup();
    render(
      <ConnectorsPane
        skills={[
          { name: 'research', description: '把一个模糊问题查清楚' },
          { name: '手写的' },
          { name: 'reviewing', description: '对照清单走查' },
        ]}
      />,
    );
    await user.click(screen.getByRole('tab', { name: '技能' }));
    await user.type(document.querySelector('[data-asset-search]')!, '走查');
    expect(cardsOf('skill')).toEqual([{ name: 'reviewing', description: '对照清单走查' }]);
    const search = document.querySelector('[data-asset-search]') as HTMLInputElement;
    await user.clear(search);
    await user.type(search, '手写');
    expect(cardsOf('skill')).toEqual([{ name: '手写的' }]);
  });

  it('专家卡片带缩写头像，点卡仍打开编辑器', async () => {
    const user = userEvent.setup();
    const read = vi.fn(async () => '# 专家');
    render(
      <ConnectorsPane
        experts={[{ name: 'researcher', description: '调研员' }]}
        onReadAsset={read}
        onWriteAsset={vi.fn()}
      />,
    );
    await user.click(screen.getByRole('tab', { name: '专家' }));
    expect(
      document.querySelector(
        '[data-connector-kind="expert"][data-asset-id="researcher"] [data-asset-avatar]',
      ),
    ).not.toBeNull();
    await user.click(
      document.querySelector('[data-connector-kind="expert"][data-asset-id="researcher"]')!,
    );
    expect(read.mock.calls).toEqual([['expert', 'researcher']]);
  });

  it('带描述的技能进精选条，换一批不丢条目', async () => {
    const user = userEvent.setup();
    render(
      <ConnectorsPane
        skills={[{ name: 'a', description: '甲' }, { name: 'b', description: '乙' }, { name: 'c' }]}
      />,
    );
    await user.click(screen.getByRole('tab', { name: '技能' }));
    const featuredOf = (): string[] =>
      [...document.querySelectorAll('[data-skill-featured]')].map(
        (one) => (one as HTMLElement).dataset.skillFeatured ?? '',
      );
    expect(featuredOf().sort()).toEqual(['a', 'b']);
    await user.click(document.querySelector('[data-skill-shuffle]')!);
    expect(featuredOf().sort()).toEqual(['a', 'b']);
  });

  it('有写入能力才出现添加技能入口', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ConnectorsPane skills={[{ name: 'research' }]} />);
    await user.click(screen.getByRole('tab', { name: '技能' }));
    expect(document.querySelector('[data-add-skill]')).toBeNull();
    rerender(
      <ConnectorsPane
        skills={[{ name: 'research' }]}
        onReadAsset={async () => '# x'}
        onWriteAsset={vi.fn()}
      />,
    );
    expect(document.querySelector('[data-add-skill]')).not.toBeNull();
    await user.click(document.querySelector('[data-add-skill]')!);
    expect(document.querySelector('[data-asset-editor]')).not.toBeNull();
  });
});
