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
 *
 * ## 「还剩哪条路」由 `composer-team.test.tsx` 守着
 *
 * 这份用例全是否定断言，它单独立不住——把 `teamPicker` 从 `AppComposer` 上整个删掉，
 * 这里三条照样绿。真正回答「删了它谁会变成永远到不了」的是那一份：`/` 里那一分区
 * 选中之后要发出 `team.select`。两份合起来才是一条完整的判据。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { ConnectorsPane } from '@/app/composition/AppPanes.js';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';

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
      onUpload={async (name) => ({ path: `uploads/${name}` })}
      onSelectWorkspace={() => undefined}
      onCreateWorkspace={() => undefined}
    />,
  );
}

/**
 * **断言的是「这一排装了什么」，不是「`data-team-pick` 不在」。**
 *
 * 后者曾经是这份用例的写法，而它有一个致命性质：那个标记只写在 `ComposerTeam.tsx`
 * 里，那个组件从出生起就没有任何人 import 过。于是这条断言**在任何实现下都为真**，
 * 组件被删掉之后更是连拼错的机会都没有了——一条永远不会红的用例。
 *
 * 改成"这一排恰好装着工作区与权限两格"之后它才有区分力：任何人往页脚加回一格
 * （无论那一格叫什么、带什么标记）都会红，那时得有人重新回答「这一格该不该在」。
 */
/*
 * **浮层查 `baseElement`，不查 `container`。**
 *
 * 菜单与面板现在经 `DocumentOverlay` portal 到 `document.body`——那是浮层该待的地方
 * （逃出祖先的裁剪与层叠上下文），antd 自己的 Dropdown 一直如此。`view.container`
 * 只是挂载节点，portal 出去的东西不在它里面，于是这些查询一律落空。
 *
 * 改成 `baseElement`（RTL 的文档级作用域）**不是放宽**：元素仍必须存在、仍必须能从这次
 * 渲染的文档里查到；断言「不存在」的那几条作用域反而更大了，更严不更松。
 */
describe('输入框左侧操作组装配工作区与权限', () => {
  it('紧接附件后，恰好两格且团队不在其中', () => {
    const view = composer();
    const left = view.baseElement.querySelector('[data-composer-tools="left"]');
    const attachment = left?.querySelector('[data-composer-attach]');
    const footer = view.baseElement.querySelector('[data-composer-footer]');

    expect(left).not.toBeNull();
    expect(attachment).not.toBeNull();
    expect(footer?.parentElement).toBe(left);
    expect(attachment?.compareDocumentPosition(footer!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(footer?.children.length).toBe(2);
    expect(footer?.querySelector('[data-workspace-pick]')).not.toBeNull();
    expect(footer?.querySelector('[data-permission-pick]')).not.toBeNull();
  });
});

describe('+ 号菜单里只剩技能一档', () => {
  it('展开后列出来的入口恰好是技能这一个', async () => {
    const view = composer();

    // 走 `userEvent`：裸 `click()` 不触发 React 的合成事件链，菜单根本不会展开
    // ——那样断言"专家档不在"是恒真的，一条区分力都没有。
    await userEvent.click(view.getByLabelText('添加'));

    expect(view.baseElement.querySelector('[data-plus-menu]')).not.toBeNull();
    // 列出全集再比，而不是逐个点名"专家不在""团队不在"：点名只挡得住旧名字，
    // 换个名字加回来照样绿。
    const items = [...view.baseElement.querySelectorAll('[data-plus-item]')].map((node) =>
      node.getAttribute('data-plus-item'),
    );
    expect(items).toEqual(['skill']);
  });
});

describe('插件页里不再有专家页签', () => {
  it('页签里没有专家那一格', () => {
    const view = render(<ConnectorsPane skills={[]} experts={EXPERT_ASSETS} teams={[]} />);

    expect(view.baseElement.querySelector('[data-tab="experts"]')).toBeNull();
  });

  it('技能与插件两档还在——撤掉的只是专家', () => {
    const view = render(<ConnectorsPane skills={[]} experts={EXPERT_ASSETS} teams={[]} />);

    expect(view.baseElement.querySelector('[data-tab="skills"]')).not.toBeNull();
    expect(view.baseElement.querySelector('[data-tab="plugins"]')).not.toBeNull();
  });
});
