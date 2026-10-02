// @vitest-environment jsdom
/**
 * **定时任务编辑页上「技能」与「专家」是两件不同的事，两颗按钮就得给两份清单。**
 *
 * 这一份守的是一个已经发生过的缺陷：骨架把**未过滤的整份资产清单**递给了编辑页的
 * `skills` 那一格，而 `SkillPicker` 本来就会把 `kind === 'expert'` 的行渲染出来并
 * 标注「专家」。于是编辑页上并排两颗按钮：点「技能」，清单里有一行明明白白写着
 * 「专家」，选中 → `promptWithSkill` 往提示词里追加一段 `@expert{...}` 文本，而旁边
 * 「专家」那一格**仍是空的**。
 *
 * 用户以为召唤好了。任务跑起来时那位专家的正文与他那几份技能一份都没装——两样都在
 * `createAgent` 那一刻定死，一段文本改变不了它们（`AutomationEditor` 的 `AssetRow`
 * 上写着这条裁决）。**屏幕上、日志里、文档里都没有一个字说明为什么。**
 *
 * 判据落在**两个清单各自装着什么**上，不断措辞：`SkillPicker` 每一行都带
 * `data-asset-kind`，那是机器事实。
 */
import { cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { createFakeHost } from './fake-app-host.js';
import { renderAutomationSurface } from './automation-surface-harness.js';

afterEach(cleanup);

const NO_SERVICE = {
  state: 'unavailable',
  detail: '当前版本尚未提供执行定时任务的后台服务。',
};

/** 一台**同时装着技能与专家**的机器。两者都在，这条缺陷才有形状。 */
function hostWithBothKinds() {
  const host = createFakeHost();
  const inner = host.call.bind(host);
  host.call = async (method, params) => {
    // 没有工作区就一份资产都不会取——那时这条缺陷根本没有形状。
    if (method === 'workspace.list') {
      return [{ id: 'main', name: 'main' }];
    }
    if (method === 'plugin.list') {
      return [{ id: 'fixture-skill', controls: ['skill.list'] }];
    }
    if (method === 'plugin.call' && params?.method === 'skill.list') {
      return [{ name: 'systematic-debugging' }];
    }
    if (method === 'expert.list') {
      return [{ name: 'researcher', displayName: '研究员' }];
    }
    // 召唤目录走的是另一条路（`summon.list`），与上面那份资产清单不是同一份数据。
    if (method === 'summon.list') {
      return {
        experts: [
          { id: 'researcher', lead: 'researcher', members: [], skills: [], source: 'workspace' },
        ],
        teams: [],
      };
    }
    if (method.startsWith('automation.')) {
      host.calls.push(params === undefined ? { method } : { method, params });
      return { scheduler: NO_SERVICE, tasks: [], runs: [] };
    }
    return inner(method, params);
  };
  return host;
}

const pick = (selector: string): HTMLElement =>
  document.querySelector(selector) as unknown as HTMLElement;

const kindsIn = (selector: string): readonly string[] =>
  [...document.querySelectorAll(`${selector} [data-asset-kind]`)].map(
    (one) => one.getAttribute('data-asset-kind') ?? '',
  );

describe('编辑页那颗「技能」按钮只列技能', () => {
  it('技能清单里一行专家都没有，而技能自己在', async () => {
    const user = userEvent.setup();
    renderAutomationSurface(hostWithBothKinds(), {
      assets: [
        { kind: 'skill', id: 'systematic-debugging', workspaceId: 'ws-1' },
        { kind: 'expert', id: 'researcher', workspaceId: 'ws-1', displayName: '研究员' },
      ],
      summons: [
        {
          kind: 'expert',
          id: 'researcher',
          lead: 'researcher',
          members: [],
          skills: [],
          source: 'package',
        },
      ],
    });
    await waitFor(() => {
      expect(pick('[data-automation-new]')).not.toBeNull();
    });
    await user.click(pick('[data-automation-new]'));
    await user.click(pick('[data-automation-skills]'));

    const kinds = kindsIn('[data-skill-menu]');
    expect(kinds).not.toContain('expert');
    expect(kinds).toContain('skill');
  });

  /**
   * **对照：那位专家并没有从这一页上消失，他在自己那颗按钮底下。**
   *
   * 没有这一条，"把 `summons` 也一起清空"同样能让上面那条全绿——而那是另一个缺陷：
   * 编辑页从此再也召唤不了任何人。
   */
  it('专家仍然在「专家」那颗按钮底下选得到', async () => {
    const user = userEvent.setup();
    renderAutomationSurface(hostWithBothKinds(), {
      assets: [
        { kind: 'skill', id: 'systematic-debugging', workspaceId: 'ws-1' },
        { kind: 'expert', id: 'researcher', workspaceId: 'ws-1', displayName: '研究员' },
      ],
      summons: [
        {
          kind: 'expert',
          id: 'researcher',
          lead: 'researcher',
          members: [],
          skills: [],
          source: 'package',
        },
      ],
    });
    await waitFor(() => {
      expect(pick('[data-automation-new]')).not.toBeNull();
    });
    await user.click(pick('[data-automation-new]'));
    await user.click(pick('[data-automation-summon]'));

    expect(
      document.querySelector('[data-summon-menu] [data-summon-id="researcher"]'),
    ).not.toBeNull();
  });
});
