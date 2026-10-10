/**
 * **输入框不替插件摆「选人」入口。**
 *
 * 页脚只装工作区与权限两格，`+` 号在没有宿主能力时一档领域入口都不列；召唤只从 `/` 与
 * `+` 的召唤两档进（由宿主的召唤目录决定有没有），插件的 `@` 候选由通用提供者贡献
 * （design §23.22）。这份用例全是「装了什么」的全集断言——往页脚或 `+` 加回任何一格都会红。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';

afterEach(cleanup);

/**
 * **必须把数据喂满了再断言"它不在"。**
 *
 * 不传 `assets` 时这几处本来就不渲染——那样的用例一条区分力都没有。所以这里给全：
 * 有专家资产，然后再问它在不在。
 */
const EXPERT_ASSETS = [{ kind: 'expert', name: 'researcher', description: '调研员' }] as never;

function composer() {
  return render(
    <AppComposer
      assets={EXPERT_ASSETS}
      workspaceId="ws"
      sandboxMode="workspace-write"
      placement="transcript"
      files={[]}
      workspaces={[]}
      dispatch={() => undefined}
      onSend={() => undefined}
      onStop={() => undefined}
      onUpload={async (file) => ({ path: `uploads/${file.name}` })}
      onSelectWorkspace={() => undefined}
      onCreateWorkspace={() => undefined}
    />,
  );
}

/**
 * **断言的是「这一排装了什么」，不是「某个标记不在」。**
 *
 * 后者曾经是这份用例的写法，而那个标记所在的组件从出生起就没有任何人 import 过，于是那条
 * 断言**在任何实现下都为真**——一条永远不会红的用例。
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
  it('紧接附件后，恰好工作区与权限两格', () => {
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

describe('+ 号菜单不复制插件入口', () => {
  it('没有宿主能力时不列领域入口', async () => {
    const view = composer();

    // 走 `userEvent`：裸 `click()` 不触发 React 的合成事件链，菜单根本不会展开
    // ——那样断言"专家档不在"是恒真的，一条区分力都没有。
    await userEvent.click(view.getByLabelText('添加'));

    expect(view.baseElement.querySelector('[data-plus-menu]')).not.toBeNull();
    // 列出全集再比，而不是逐个点名"某一档不在"：点名只挡得住旧名字，
    // 换个名字加回来照样绿。
    const items = [...view.baseElement.querySelectorAll('[data-plus-item]')].map((node) =>
      node.getAttribute('data-plus-item'),
    );
    expect(items).toEqual([]);
  });
});
