// @vitest-environment jsdom
/**
 * **召唤目录上没设头像的那一格画字母，不画通用图标**（`topos-agent-identity` D5，
 * 初稿 `assets/ux-03-summon-catalog.png`）。
 *
 * 表单那一格（`AvatarField`）画的一直是显示名首字，而目录这一侧走 `AgentAvatar`
 * ——它的缺省退化是一枚 `AgentIcon` 垫在 tone 色块上。同一位 Agent 因此在两屏上
 * 两张脸；何况一整排长得一样的通用图标本来就认不出谁是谁，那一格于是不承担任何区分。
 *
 * ## 判据取结构与"这个字从哪个名字来"，不取字面量
 *
 * `topos/no-presentation-assertion` 不许断言渲染文案。这里断的是两件有区分力的事：
 *
 *  1. **画的是字还是图标**：兜底图标那一支渲染的是一枚 `svg`，字母那一支没有。
 *  2. **字是从哪个名字取的**：夹具刻意让标识与显示名的首字不同——按 `id` 取的实现
 *     在这一条上当场红，而屏幕上那两种写法长得一样近，不会有任何一处报错。
 *
 * ## 小队那一档不跟着改
 *
 * 一个小队没有一张脸，字母会把它读成一位成员；`users-round` 那一枚回答的正是
 * 「这是一群人」。所以第三条是**反向**断言：小队那一格仍旧是图标。
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { initialsOf } from '@topos/ui/shared/ui/AgentAvatar.js';
import { afterEach, describe, expect, it } from 'vitest';

import { SummonCatalogPane } from '@/features/skill-catalog/index.js';
import type { SummonCard } from '@/features/skill-catalog/model/summon-catalog.js';
import { SummonPicker } from '@/features/skill-catalog/ui/SummonPicker.js';

afterEach(cleanup);

/**
 * 一位没设头像的自建 Agent。**标识与显示名的首字刻意不同**：`reviewer` 取出来是
 * `RE`，「评审员」取出来是「评」——按 `id` 取的实现于是分得出来。
 */
const REVIEWER: SummonCard = {
  kind: 'expert',
  id: 'reviewer',
  lead: 'reviewer',
  displayName: '评审员',
  profession: '变更复核',
  displayDescription: '按工作项参与协作',
  members: [],
  skills: [],
  source: 'package',
  workspaceId: 'w1',
};

/** 一个小队：没有一张脸，那一格该留给「这是一群人」那枚图标。 */
const SQUAD: SummonCard = {
  kind: 'team',
  id: 'review-squad',
  lead: 'tech-lead',
  displayName: '评审小队',
  members: ['tech-lead', 'engineer'],
  people: {
    'tech-lead': { displayName: '晓航', profession: '技术负责人', role: 'leader' },
    engineer: { displayName: '阿远', profession: '开发工程师', role: 'member' },
  },
  skills: [],
  source: 'package',
};

function faceOf(root: Element | null): Element | null {
  return root?.querySelector('[data-agent-avatar]') ?? null;
}

describe('召唤目录卡的兜底脸', () => {
  it('没设头像的 Agent 画的是显示名首字，不是一枚通用图标', () => {
    render(<SummonCatalogPane cards={[REVIEWER]} query="" />);

    const face = faceOf(document.querySelector('[data-summon-card="reviewer"]'));
    expect(face?.textContent).toBe(initialsOf('评审员'));
    expect(face?.querySelector('svg')).toBeNull();
  });

  it('小队那一格仍旧是图标——一个小队没有一张脸，字母会把它读成一位成员', () => {
    render(<SummonCatalogPane cards={[SQUAD]} query="" />);

    const face = faceOf(document.querySelector('[data-summon-card="review-squad"]'));
    expect(face?.querySelector('svg')).not.toBeNull();
    expect(face?.textContent).toBe('');
  });

  it('详情弹窗头上那一格与卡片同一个字', async () => {
    const user = userEvent.setup();
    render(<SummonCatalogPane cards={[REVIEWER]} query="" />);

    await user.click(screen.getByRole('button', { name: /评审员/u }));

    const detail = await waitFor(() => {
      const found = document.querySelector('[data-summon-detail="reviewer"]');
      expect(found).not.toBeNull();
      return found;
    });
    expect(faceOf(detail)?.textContent).toBe(initialsOf('评审员'));
  });

  /**
   * **名单上那几位也是人。** 小队自己那一格留给图标，名单里每一行却各是一位 Agent
   * ——那几行画成一排一样的图标，与「谁是谁」这件事一个字都对不上。
   */
  it('小队名单里每一位画的是那一位的人名首字', async () => {
    const user = userEvent.setup();
    render(<SummonCatalogPane cards={[SQUAD]} query="" />);

    await user.click(screen.getByRole('button', { name: /评审小队/u }));

    const lead = await waitFor(() => {
      const found = document.querySelector('[data-summon-member="tech-lead"]');
      expect(found).not.toBeNull();
      return found;
    });
    expect(faceOf(lead)?.textContent).toBe(initialsOf('晓航'));
  });
});

describe('召唤选择器那一列的兜底脸', () => {
  it('Agent 那几行画字母，小队那一行仍是图标', () => {
    render(
      <SummonPicker
        cards={[REVIEWER, SQUAD]}
        summoned={null}
        query=""
        onQuery={() => undefined}
        onPick={() => undefined}
      />,
    );

    const agent = faceOf(document.querySelector('[data-summon-id="reviewer"]'));
    const squad = faceOf(document.querySelector('[data-summon-id="review-squad"]'));
    expect(agent?.textContent).toBe(initialsOf('评审员'));
    expect(squad?.querySelector('svg')).not.toBeNull();
  });
});
