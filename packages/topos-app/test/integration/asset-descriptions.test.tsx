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
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ConnectorsPane } from '@/app/composition/AppPanes.js';
import { assetsOf } from '@/features/skill-catalog/data/asset-adapter.js';
import { loadWorkspaceAssets } from '@/features/skill-catalog/data/catalog-commands.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

afterEach(() => {
  cleanup();
});

function fakeBridge(rows: Readonly<Record<string, unknown>>): HostBridge {
  return {
    call: vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === 'plugin.list') {
        return [{ id: 'fixture-skill', controls: ['skill.list'] }];
      }
      const target =
        method === 'plugin.call' && typeof params?.method === 'string' ? params.method : method;
      return rows[target] ?? [];
    }),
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

  it('工作流那一栏撤了，有名字也不摆出来', () => {
    render(<ConnectorsPane workflows={['走查']} />);

    expect(document.querySelector('[data-tab="workflows"]')).toBeNull();
    expect(cardsOf('workflow')).toEqual([]);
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

  /**
   * **精选条撤了：一屏里每个技能只出现一次。**
   *
   * 它此前把带描述的前四条又摆了一遍，而下面那张网格里同样有——用户看到的是前四个
   * 技能各印两张卡，中间还夹着一个「换一批」。
   *
   * 判据是**每个名字的出现次数**，不是「某个标记不存在」：后者换个标记名就恒真了
   * （本轮评审在别处正好抓到过这种断言）。按次数断的话，精选条以任何形态回来都会红。
   */
  it('一屏里每个技能只出现一次——精选条不许以任何形态回来', async () => {
    const user = userEvent.setup();
    render(
      <ConnectorsPane
        skills={[{ name: 'a', description: '甲' }, { name: 'b', description: '乙' }, { name: 'c' }]}
      />,
    );

    await user.click(screen.getByRole('tab', { name: '技能' }));

    const names = cardsOf('skill').map((one) => one.name);
    expect(names).toEqual(['a', 'b', 'c']);
    expect(new Set(names).size).toBe(names.length);
    // 「换一批」是那一条独有的入口：它还在，就说明条也还在。
    expect(document.querySelector('[data-skill-shuffle]')).toBeNull();
  });

  /**
   * **「添加技能」这个入口撤了。**
   *
   * 在这一页手写一份空技能是个几乎没人用的动作——技能是攒出来或者装进来的，
   * 而两条入口并排摆着，用户每次都要先分辨"添加"和"安装"差在哪。留一条
   * （安装），少一次分辨。
   *
   * **编辑器本身没撤**：点已有的那张卡照样打得开（下一条守着它）。
   */
  it('技能页不再有「添加技能」这个入口', async () => {
    const user = userEvent.setup();
    render(
      <ConnectorsPane
        skills={[{ name: 'research' }]}
        onReadAsset={async () => '# x'}
        onWriteAsset={vi.fn()}
      />,
    );
    await user.click(screen.getByRole('tab', { name: '技能' }));

    expect(document.querySelector('[data-add-skill]')).toBeNull();
  });

  it('已有技能仍然点得开来编辑——撤掉的只是「新建一份空的」', async () => {
    const user = userEvent.setup();
    render(
      <ConnectorsPane
        skills={[{ name: 'research' }]}
        onReadAsset={async () => '# x'}
        onWriteAsset={vi.fn()}
      />,
    );
    await user.click(screen.getByRole('tab', { name: '技能' }));
    await user.click(document.querySelector('[data-skill-detail="research"]')!);

    await waitFor(() => {
      expect(document.querySelector('[data-asset-editor]')).not.toBeNull();
    });
  });
});
