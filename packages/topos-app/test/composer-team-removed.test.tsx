/**
 * **专家与团队从"选"这条路上撤掉。**
 *
 * 三处一起（用户裁决）：插件页的专家页签、输入框 `+` 里的专家与团队两档、
 * 以及输入框底部那个团队选择器。
 *
 * ## 撤的是「选」，不是「有」
 *
 * 专家与团队仍然是运行时的真实概念：模型照样派子代理、组团队，转录里照样有
 * `TeamBoard`（"人在哪"那块）与子代理卡。撤掉的只是**让用户在发消息前手工挑一个**
 * 这条交互——那要求他在还没开始干活时就答"该派谁"，而那正是他要 Topos 替他判断的事。
 *
 * 因此这份用例**只钉入口不在了**，不碰 `TeamBoard` 与子代理那一侧。混着钉的话，
 * 下次有人恢复运行时展示会被这里误伤。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { AppComposer } from '@/AppComposer.js';
import { ConnectorsPane } from '@/AppPanes.js';

afterEach(cleanup);

/**
 * **必须把数据喂满了再断言"它不在"。**
 *
 * 不传 `teamPicker` / `assets` 时这几处本来就不渲染——那样的用例在移除之前也是绿的，
 * 一条区分力都没有（这是写这份用例时实测到的：三条断言在改动前就全绿）。
 * 所以这里给全：有团队可选、有专家资产，然后再问它在不在。
 */
const TEAM_PICKER = {
  teamChoices: [{ id: 't1', builtin: false }],
  currentTeam: 't1',
  onPickTeam: () => undefined,
  onOpenTeams: () => undefined,
} as never;

const EXPERT_ASSETS = [{ kind: 'expert', name: 'researcher', description: '调研员' }] as never;

function composer() {
  return render(
    <AppComposer
      teamPicker={TEAM_PICKER}
      assets={EXPERT_ASSETS}
      workspaceId="ws"
      sandboxMode="workspace-write"
      placement="transcript"
      pendingSkill=""
      files={[]}
      workspaces={[]}
      dispatch={() => undefined}
      onSend={() => undefined}
      onStop={() => undefined}
      onSelectWorkspace={() => undefined}
      onCreateWorkspace={() => undefined}
    />,
  );
}

describe('输入框里不再有团队选择器', () => {
  it('底部那一排没有团队那一档', () => {
    const view = composer();

    // 选择器本体的标记是 `data-team-pick`（`ComposerTeam.tsx`）。
    expect(view.container.querySelector('[data-team-pick]')).toBeNull();
  });
});

describe('+ 号菜单里不再有专家与团队', () => {
  it('展开后只剩技能那一档相关的入口', async () => {
    const view = composer();

    // 走 `userEvent`：裸 `click()` 不触发 React 的合成事件链，菜单根本不会展开
    // ——那样断言"专家档不在"是恒真的，一条区分力都没有。
    await userEvent.click(view.getByLabelText('添加'));

    expect(view.container.querySelector('[data-plus-menu]')).not.toBeNull();

    expect(view.container.querySelector('[data-plus-item="expert"]')).toBeNull();
    expect(view.container.querySelector('[data-plus-item="team"]')).toBeNull();
  });
});

describe('插件页里不再有专家页签', () => {
  it('页签里没有专家那一格', () => {
    const view = render(<ConnectorsPane skills={[]} experts={EXPERT_ASSETS} teams={[]} />);

    expect(view.container.querySelector('[data-tab="experts"]')).toBeNull();
  });

  it('技能与插件两档还在——撤掉的只是专家', () => {
    const view = render(<ConnectorsPane skills={[]} experts={EXPERT_ASSETS} teams={[]} />);

    expect(view.container.querySelector('[data-tab="skills"]')).not.toBeNull();
    expect(view.container.querySelector('[data-tab="plugins"]')).not.toBeNull();
  });
});
