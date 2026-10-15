/**
 * **引导页选工作区：点一下唤起系统文件夹对话框，而不是让用户敲一个名字。**
 *
 * 敲名字那一版有两个真问题：
 *
 *  1. **它问的不是用户想答的那件事。** 工作区是"Topos 能读写的那个目录"，用户心里
 *     已经有一个（某个项目文件夹）。让他敲名字，等于让他猜"这个名字会变成哪儿的目录"
 *     ——而落点由宿主定，屏幕上一个字都没说。
 *  2. **第一次打开就要求他凭空造一个概念。** 那是整个应用的第一屏。
 *
 * 这条路本来就设计好了：`workspaceIdFromPath` 的注释明写「系统文件夹对话框给出的是
 * 绝对路径」，`ComposerWorkspace` 里已经在这么用（`openPickedFolder`）。引导页是唯一
 * 还停在输入框上的地方。
 *
 * 判据落在**行为**上：点了有没有唤起选择器、拿到路径之后交出去的 id 是不是最后一段。
 * 不断言文案。
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { Onboarding } from '@/app/onboarding/Onboarding.js';

let picked: string | undefined;
let pickCalls = 0;

beforeEach(() => {
  picked = undefined;
  pickCalls = 0;
  // 壳注入的那个钩子（`pick-folder.ts` 的第一层）：桌面端真实走的是它。
  window.__TOPOS_PICK_FOLDER = async () => {
    pickCalls += 1;
    return picked;
  };
});

afterEach(() => {
  cleanup();
  delete window.__TOPOS_PICK_FOLDER;
});

function renderStep(onCreateWorkspace: (workspaceId: string, root?: string) => void) {
  return render(
    <Onboarding
      displayName="老赵"
      workspaces={[]}
      models={[{ id: 'm1', name: 'm1' } as never]}
      currentModelId="m1"
      modelChannels={[]}
      onSaveName={() => undefined}
      onSkipName={() => undefined}
      onCreateWorkspace={onCreateWorkspace}
      onModelAction={async () => undefined}
    />,
  );
}

describe('引导页的工作区这一步', () => {
  it('桌面端同时提供选择已有目录与按名称创建', () => {
    const view = renderStep(() => undefined);

    expect(view.container.querySelector('[data-onboarding-pick-workspace]')).not.toBeNull();
    expect(view.container.querySelector('[data-onboarding-workspace]')).not.toBeNull();
  });

  it('浏览器里隐藏无效的目录入口，但仍可按名称创建', async () => {
    delete window.__TOPOS_PICK_FOLDER;
    const created: string[] = [];
    const view = renderStep((id) => created.push(id));

    expect(view.container.querySelector('[data-onboarding-pick-workspace]')).toBeNull();
    await userEvent.type(
      view.container.querySelector('[data-onboarding-workspace]') as Element,
      '产品研发',
    );
    await userEvent.click(
      view.container.querySelector('[data-onboarding-create-workspace]') as Element,
    );
    expect(created).toEqual(['产品研发']);
  });

  it('点它唤起系统文件夹对话框', async () => {
    const view = renderStep(() => undefined);

    await userEvent.click(
      view.container.querySelector('[data-onboarding-pick-workspace]') as Element,
    );

    await waitFor(() => {
      expect(pickCalls).toBe(1);
    });
  });

  it('选中之后按路径的最后一段建工作区', async () => {
    const created: string[] = [];
    picked = '/Users/zhaoxu/Documents/topos';
    const view = renderStep((id) => created.push(id));

    await userEvent.click(
      view.container.querySelector('[data-onboarding-pick-workspace]') as Element,
    );

    await waitFor(() => {
      expect(created).toEqual(['topos']);
    });
  });

  /**
   * **挑中的那条路径要跟着交出去，不能只留最后一段。**
   *
   * id 是目录名（core 的 `assertSafePathSegment` 只收单段），但**落点是整条路径**。
   * 此前这里只交 id，宿主拿不到根，于是一路退回 `~/topos/<id>`——用户在 Windows 上
   * 挑了 D 盘一个文件夹，产物却写进 `C:\Users\<他>\topos\<id>`。
   *
   * 两个值都要：一个回答"叫什么"，一个回答"在哪儿"。
   */
  it('把挑中的整条路径一起交出去，不只是最后一段', async () => {
    const created: { id: string; root?: string | undefined }[] = [];
    picked = 'D:\\projects\\myproject';
    const view = renderStep((id, root) => created.push({ id, root }));

    await userEvent.click(
      view.container.querySelector('[data-onboarding-pick-workspace]') as Element,
    );

    await waitFor(() => {
      expect(created).toEqual([{ id: 'myproject', root: 'D:\\projects\\myproject' }]);
    });
  });

  /**
   * 取消**不是失败**：不建工作区，也不在界面上留下任何"选过一次"的痕迹。
   *
   * 后半句是变异检验补出来的：只断言"没建"的话，把取消那条早退删掉照样全绿——
   * 因为 `workspaceIdFromPath(undefined)` 恰好也推不出 id，被下一道闸兜住了。
   * 于是判据挪到**能区分的那一层**：取消之后按钮上不该记着一条路径。
   */
  it('用户取消了对话框就什么都不做', async () => {
    const created: string[] = [];
    picked = undefined;
    const view = renderStep((id) => created.push(id));
    const button = view.container.querySelector('[data-onboarding-pick-workspace]') as Element;

    await userEvent.click(button);

    await waitFor(() => {
      expect(pickCalls).toBe(1);
    });
    expect(created).toEqual([]);
    expect(button.getAttribute('data-picked-path')).toBe('');
  });

  /**
   * 路径推不出合法 id（例如挑到了文件系统根）时**不许交出去**：
   * core 的 `assertSafePathSegment` 会当场拒，而那次拒绝发生在宿主那一侧，
   * 用户看到的是一次没有解释的失败。
   */
  it('路径推不出合法 id 就不建', async () => {
    const created: string[] = [];
    picked = '/';
    const view = renderStep((id) => created.push(id));

    await userEvent.click(
      view.container.querySelector('[data-onboarding-pick-workspace]') as Element,
    );

    await waitFor(() => {
      expect(pickCalls).toBe(1);
    });
    expect(created).toEqual([]);
  });

  it('这一步仍然没有跳过的出口——没有工作区就没法干活', () => {
    renderStep(() => undefined);

    expect(screen.queryByText('先跳过')).toBeNull();
  });
});
