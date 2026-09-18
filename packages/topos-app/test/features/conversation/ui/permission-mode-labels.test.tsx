/**
 * **同一档执行权限，界面上只许有一个名字。**
 *
 * ## 这个病长什么样
 *
 * `workspace-write` 这一档此前在三处各有一个说法：输入框的盾牌菜单写「仅工作区」、
 * 定时任务编辑页写「工作区内可写」、定时任务列表卡片写「可写入工作区」。`read-only`
 * 两处写「只读」、一处写「仅读取」。用户在编辑页选定一档、回到列表看到另一个词、
 * 去对话框里又看到第三个——他没有任何办法判断这三处说的是不是同一件事，
 * 而三份实现各自都"对"，没有任何一处会报错。
 *
 * ## 判据是**结构性事实**，不是文案
 *
 * 这份用例一个字面量都不写死：它比的是**三处交出来的是不是同一个字符串**，
 * 来源是不是同一张表。措辞将来怎么改都不会误红；而任何一处重新写死一份自己的词，
 * 三条里至少一条当场红。
 *
 * 断言里出现的字符串全部取自被测模块自己导出的常量，因此改文案不改结论。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AUTOMATION_APPROVED_MODES,
  AUTOMATION_APPROVED_MODE_LABELS,
  AUTOMATION_APPROVED_MODE_OPTIONS,
} from '@topos/plugin-automation/surface/model/automation-draft.js';
import { approvedModeLabelOf } from '@topos/plugin-automation/surface/model/automation-view.js';
import { ComposerPermission } from '@/features/conversation/ui/composer/ComposerPermission.js';
import { SANDBOX_MODE_LABELS } from '@/shared/lib/sandbox-labels.js';
import { SANDBOX_CHOICES } from '@/shared/lib/slash.js';

afterEach(cleanup);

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
describe('执行权限的档位名只有一份', () => {
  /** 编辑页那组单选（`AUTOMATION_APPROVED_MODE_OPTIONS`）与列表卡片（`approvedModeLabelOf`）。 */
  it('定时任务的编辑页与列表卡片读的是同一个名字', () => {
    for (const mode of AUTOMATION_APPROVED_MODES) {
      const inEditor = AUTOMATION_APPROVED_MODE_OPTIONS.find((one) => one.value === mode)?.label;
      expect(inEditor).toBe(approvedModeLabelOf(mode));
    }
  });

  /** 定时任务那两处与输入框那个盾牌菜单同源。 */
  it('定时任务与输入框工具条读的也是同一个名字', () => {
    for (const mode of AUTOMATION_APPROVED_MODES) {
      expect(AUTOMATION_APPROVED_MODE_LABELS[mode]).toBe(SANDBOX_MODE_LABELS[mode]);
    }
  });

  /**
   * **真的画到屏幕上的那个词**也要是同一个。
   *
   * 上面两条比的是常量之间的关系；这一条渲染真的组件，挡住"常量对得上、组件却另画
   * 一个词"这条路——那正是这个病当初的形态（`sandboxLabel` 是组件自己的一个函数）。
   */
  it('盾牌菜单画出来的那几个词就是那张表里的词', () => {
    const view = render(<ComposerPermission sandboxMode="workspace-write" onChange={vi.fn()} />);
    fireEvent.click(view.baseElement.querySelector('[data-permission-pick]')!);

    const painted = [...view.baseElement.querySelectorAll('[data-sandbox-option]')].map(
      (node) => node.textContent ?? '',
    );
    expect(painted).toEqual(SANDBOX_CHOICES.map((mode) => SANDBOX_MODE_LABELS[mode]));
  });

  /**
   * **三档各不相同。** 少了这一条，一份把三个值全填成同一个字符串的表能让上面三条
   * 全绿——而屏幕上会是三个一模一样的选项。
   */
  it('三档的名字互不相同', () => {
    const named = SANDBOX_CHOICES.map((mode) => SANDBOX_MODE_LABELS[mode]);
    expect(new Set(named).size).toBe(SANDBOX_CHOICES.length);
  });
});
