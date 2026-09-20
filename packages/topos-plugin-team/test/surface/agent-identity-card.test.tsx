// @vitest-environment jsdom
/**
 * **自建 Agent 也画得出自己的身份**（`topos-agent-identity` D5、UX-02 / UX-03）。
 *
 * 用户的原话是「本质上就是原来的专家概念」：随仓那几位在目录里有头像、有擅长领域、
 * 有三条「试试这样问我」，自建的那些一格都没有。这份用例守的是那三格真的上了屏，
 * 以及**没写的那一节整节不画**——一个空标题下面什么都没有，在屏幕上与"坏了"同形。
 *
 * ## 判据一律取结构，不取文案
 *
 * `topos/no-presentation-assertion` 禁止断言渲染文案与类名，所以这里数的是
 * `data-agent-tag` / `data-agent-prompt` 这类结构标识的个数，以及
 * `data-agent-detail-section` 在不在场。**个数是有区分力的那一层**：把三枚标签
 * 渲染成一枚、或把空表渲染成一节空标题，都会当场红。
 *
 * ## 头像那条路用桩挡住，断的是"按哪个键去查"
 *
 * 引用由召唤目录那一侧一处合成（`summon-catalog.ts` 的 `cardAvatarOf`，自建那一路带的是
 * 工作区而不是包根），界面这一侧拿到的是一张**专家名 → 引用**的表。因此这里的桩就是
 * 那张表加一个取字节的 `source`，断的是**这一行按哪个键去查**——按档案 id 查是查不到的
 * （夹具里两者刻意不同名），而查不到的现象与"没设头像"完全同形，不会有任何东西报错。
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentAvatarProvider } from '@topos/ui/agent.js';

import type { AgentProfile } from '@/agent-profile.js';
import { AgentCatalogView } from '@/surface/CatalogViews.js';

afterEach(cleanup);

function profileOf(id: string, extra: Partial<AgentProfile> = {}): AgentProfile {
  return {
    id,
    displayName: id,
    description: '深耕分布式系统和高并发架构',
    instructions: '按工作项执行，并返回可核验的结果。',
    expert: `${id}-expert`,
    tools: [],
    writable: true,
    runtime: { kind: 'topos' as const },
    ...extra,
  };
}

/** 头像字节那一路的桩。**每条用例给一条独一无二的路径**：缓存是模块级的。 */
function avatarStub() {
  return { read: vi.fn(async () => ({ mediaType: 'image/png', bytes: 'AQ==' })) };
}

/**
 * 召唤目录合成好的那张表。键是**专家名**，值是工作区那一路的引用
 * （`{ id: 'workspace:<工作区>', path: 'agents/avatars/<id>.png' }`）。
 */
function avatarTable(expert: string, path: string) {
  return new Map([[expert, { id: 'workspace:w1', path }]]);
}

function renderCatalog(
  profiles: readonly AgentProfile[],
  wiring: {
    source?: { read: (ref: { id: string; path: string }) => Promise<unknown> };
    avatars?: ReadonlyMap<string, { id: string; path: string }>;
  } = {},
) {
  return render(
    <AgentAvatarProvider source={wiring.source} avatars={wiring.avatars}>
      <AgentCatalogView
        profiles={profiles}
        onEdit={() => undefined}
        onDelete={async () => undefined}
      />
    </AgentAvatarProvider>,
  );
}

function rowOf(id: string): HTMLElement {
  const row = document.querySelector(`[data-agent-catalog-id="${id}"]`);
  if (row === null) {
    throw new Error(`目录里没有 ${id} 这一行`);
  }
  return row as HTMLElement;
}

async function openDetail(name: string): Promise<HTMLElement> {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: `${name} 详情` }));
  return await waitFor(() => {
    const found = document.querySelector('[data-agent-detail]');
    expect(found).not.toBeNull();
    return found as HTMLElement;
  });
}

/**
 * 这一行上出现过的 `data-*` 名字，**头像槽里面那一层除外**。用来守「缺省态不摆标记」。
 *
 * 槽里画的是一张图还是一枚兜底图形，本来就不同形（图形自带它自己的标识），拿这一层
 * 去比等于要求两种退化长成同一棵树。**槽自己那一格仍然算**——谁要是在"没设头像"
 * 那一支上挂一枚标记，这条照样红。
 */
function markersOf(root: HTMLElement): readonly string[] {
  const names = new Set<string>();
  for (const node of root.querySelectorAll('*')) {
    if (node.parentElement?.closest('[data-agent-avatar]') != null) {
      continue;
    }
    for (const attribute of node.getAttributeNames()) {
      if (attribute.startsWith('data-')) {
        names.add(attribute);
      }
    }
  }
  return [...names].sort();
}

describe('自建 Agent 的身份', () => {
  it('详情弹窗按档案画出能力介绍、擅长领域与试试这样问我', async () => {
    renderCatalog([
      profileOf('后端架构师', {
        tags: ['后端架构', '微服务', '高可用设计'],
        quickPrompts: [
          '请设计可靠的后端架构方案。',
          '优化数据库架构和查询性能',
          '制定服务治理方案',
        ],
      }),
    ]);

    const detail = await openDetail('后端架构师');

    expect(detail.getAttribute('data-agent-detail')).toBe('后端架构师');
    expect(detail.querySelector('[data-agent-detail-section="blurb"]')).not.toBeNull();
    expect(detail.querySelectorAll('[data-agent-tag]')).toHaveLength(3);
    expect(detail.querySelectorAll('[data-agent-prompt]')).toHaveLength(3);
    expect(detail.querySelector('[data-agent-detail-runtime="topos"]')).not.toBeNull();
  });

  it('档案里没写的那一节整节不画，而不是画一个空标题', async () => {
    renderCatalog([profileOf('代码评审员')]);

    const detail = await openDetail('代码评审员');

    expect(detail.querySelector('[data-agent-detail-section="blurb"]')).not.toBeNull();
    expect(detail.querySelector('[data-agent-detail-section="tags"]')).toBeNull();
    expect(detail.querySelector('[data-agent-detail-section="prompts"]')).toBeNull();
    expect(detail.querySelectorAll('[data-agent-tag]')).toHaveLength(0);
    expect(detail.querySelectorAll('[data-agent-prompt]')).toHaveLength(0);
  });

  it('能力介绍是空串时那一节也整节不画', async () => {
    renderCatalog([profileOf('值班助手', { description: '   ' })]);

    const detail = await openDetail('值班助手');

    expect(detail.querySelector('[data-agent-detail-section="blurb"]')).toBeNull();
    expect(detail.querySelectorAll('[data-agent-blurb]')).toHaveLength(0);
  });

  it('目录卡带上擅长领域，档案没写就一枚都不摆', () => {
    renderCatalog([
      profileOf('数据分析师', { tags: ['指标建模', '可视化'] }),
      profileOf('代码评审员'),
    ]);

    expect(rowOf('数据分析师').querySelectorAll('[data-agent-tag]')).toHaveLength(2);
    expect(rowOf('代码评审员').querySelectorAll('[data-agent-tag]')).toHaveLength(0);
  });

  it('设过头像的目录卡画那张图，且是按专家名查到的那一张', async () => {
    const source = avatarStub();
    renderCatalog([profileOf('测试工程师', { avatar: 'avatars/qa.png' })], {
      source,
      avatars: avatarTable('测试工程师-expert', 'agents/avatars/qa.png'),
    });

    await waitFor(() =>
      expect(rowOf('测试工程师').querySelector('[data-agent-avatar="image"]')).not.toBeNull(),
    );
    expect(source.read).toHaveBeenCalledWith({
      id: 'workspace:w1',
      path: 'agents/avatars/qa.png',
    });
  });

  /**
   * **用户自己传的那张脸压过产品标志。** 本机命令行那几家在目录里一律画自己的品牌标志
   * （`AgentFace` 的裁决，讲的是没传头像的那些）；传过之后仍画标志的话，同一位在这一行
   * 与详情弹窗里看起来就是两位，而用户会以为自己那次上传没生效。
   */
  it('本机运行的 Agent 传过头像后，画的是那张脸而不是产品标志', async () => {
    const source = avatarStub();
    renderCatalog(
      [
        profileOf('本机开发', {
          avatar: 'avatars/dev.png',
          runtime: { kind: 'local-cli' as const, provider: 'claude' as const, command: 'claude' },
        }),
      ],
      { source, avatars: avatarTable('本机开发-expert', 'agents/avatars/dev.png') },
    );

    await waitFor(() =>
      expect(rowOf('本机开发').querySelector('[data-agent-avatar="image"]')).not.toBeNull(),
    );
    expect(rowOf('本机开发').querySelector('[data-agent-product-icon]')).toBeNull();
  });

  it('详情弹窗头上用的是同一张头像', async () => {
    const source = avatarStub();
    renderCatalog([profileOf('安全审计员', { avatar: 'avatars/security.png' })], {
      source,
      avatars: avatarTable('安全审计员-expert', 'agents/avatars/security.png'),
    });

    const detail = await openDetail('安全审计员');

    await waitFor(() => expect(detail.querySelector('[data-agent-avatar="image"]')).not.toBeNull());
    expect(source.read).toHaveBeenCalledWith({
      id: 'workspace:w1',
      path: 'agents/avatars/security.png',
    });
  });

  /**
   * **D5**：没设头像的那一位退到按名称生成的那一枚，且目录卡上**不多出任何标记**。
   *
   * 两行除了头像那一格之外一字不差，因此 `data-*` 名字的集合必须完全相同——
   * 谁要是在缺省态那一支补一枚「未设头像」的标记，这条当场红
   * （`rules/ux-design-principles.md`：缺省态不摆标记）。
   */
  it('没设头像的目录卡退到生成头像，且不比设过的那张多摆一处标记', async () => {
    const source = avatarStub();
    renderCatalog(
      [profileOf('产品经理'), profileOf('交互设计师', { avatar: 'avatars/designer.png' })],
      { source, avatars: avatarTable('交互设计师-expert', 'agents/avatars/designer.png') },
    );

    await waitFor(() =>
      expect(rowOf('交互设计师').querySelector('[data-agent-avatar="image"]')).not.toBeNull(),
    );
    expect(
      rowOf('产品经理').querySelector('[data-agent-avatar]')?.getAttribute('data-agent-avatar'),
    ).toBe('icon');
    expect(markersOf(rowOf('产品经理'))).toEqual(markersOf(rowOf('交互设计师')));
  });
});

/**
 * **三档判定只有一个主人。**
 *
 * 详情弹窗头上那张脸此前是这套判定的**第三份独立实现**，于是"目录行退到字母、
 * 弹窗头退到通用图标"——同一位 Agent 在相隔一次点击的两屏上两张脸，而当时的用例
 * 拦不住它（守的那条只测了设过头像的情形）。
 *
 * 判的是 `data-face` 这一档在两处**取到同一个值**，不是它长什么样；
 * 值本身由 `AgentFace` 说了算，这条用例不重复一份它的规则。
 */
it('目录行与详情弹窗头退到同一档', async () => {
  /* 没设头像、也没有品牌标志：三档里落在最后那一档，两处必须落在同一档。 */
  renderCatalog([profileOf('plain-agent', { displayName: '无头像的那一位' })]);
  const row = rowOf('plain-agent');
  const detail = await openDetail('无头像的那一位');

  const inRow = row.querySelector('[data-face]')?.getAttribute('data-face');
  const inDetail = detail.querySelector('[data-face]')?.getAttribute('data-face');

  expect(inRow, '目录行上一档都没挂').not.toBeUndefined();
  expect(inDetail).toBe(inRow);
});

/*
 * **运行方式要递到弹窗头上。** 少了它，品牌那一档在详情里到不了——一位跑本机
 * Claude Code 的 Agent 在目录行上是产品标志、点开却成了名字首字。
 * 变异检验当场量出来的：把那一格摘掉，上面那条"两处同一档"仍旧绿
 * （两边都退到 letter，确实"同一档"），只有这条分得出来。
 */
it('详情弹窗头也走品牌那一档', async () => {
  renderCatalog([
    profileOf('cli-agent', {
      displayName: '本机执行者',
      runtime: { kind: 'local-cli', provider: 'claude', command: '/opt/bin/claude' },
    }),
  ]);
  const detail = await openDetail('本机执行者');

  expect(detail.querySelector('[data-face]')?.getAttribute('data-face')).toBe('brand');
});
