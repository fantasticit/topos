/**
 * 技能探测：**真去列一遍**工作区的技能目录。
 *
 * 两条判据带着分量：
 *
 *  1. **不创建。** 自检不该有副作用；工作区不存在本身就是一条要报的事实。
 *  2. **列的是点名的那个工作区。** 工作区由调用方解析（命令行是「环境变量 >
 *     `ws use` 选中项 > 内置默认」，桌面是另一套），少了这一层，自检报的是
 *     另一个工作区的技能——一份看着正常、内容却答非所问的报告。
 */
import { openWorkspaceContext } from '@topos/core';
import type { ProcessContext, WorkspaceContext } from '@topos/core';

import type { SkillFacts } from '../facts.js';

import { messageOf } from './errors.js';

/**
 * 「这个工作区有哪些技能」怎么问。**由调用方给**。
 *
 * 本包不是宿主，它不认识任何插件——技能整块住在 `@topos/plugin-skill`，而三层叠加
 * （`<ws>/skills` > `<home>/skills` > 包自带）这件事的唯一答案在那个包里。自检去
 * 自己扫一遍目录的话，报出来的数会**比模型手里的少一批**，而那不报错：用户看着
 * 自检说"没有技能"，模型却在用它们。这个毛病在命令行的 `skill list` 上栽过一次。
 *
 * 只要 `list()` 一个方法：自检要报的是名字与个数，不读正文。
 */
export type SkillLister = (workspace: WorkspaceContext) => { list(): Promise<readonly string[]> };

export interface SkillProbeInput {
  /** 已经装好的进程上下文。**由调用方持有并负责释放**。 */
  readonly runtime: ProcessContext;
  readonly userId: string;
  readonly workspaceId: string;
  /**
   * 技能来源。**必填**——做成可选、缺省当"没有技能"，等于让一个忘了接线的宿主
   * 拿到一份**看着正常、内容却全是零**的自检报告，而那正是自检最不该有的失败形态。
   */
  readonly skillsOf: SkillLister;
}

export async function probeSkills(input: SkillProbeInput): Promise<SkillFacts> {
  try {
    const workspace = await openWorkspaceContext(input.runtime, {
      userId: input.userId,
      workspaceId: input.workspaceId,
      // **不创建**：自检不该有副作用。工作区不存在本身就是一条要报的事实。
      createIfMissing: false,
    });
    try {
      const names = await input.skillsOf(workspace).list();
      return {
        discovered: true,
        names,
        detail: names.length === 0 ? '工作区里没有技能目录' : `${names.length} 个`,
      };
    } finally {
      workspace.dispose();
    }
  } catch (error: unknown) {
    return { discovered: false, names: [], detail: messageOf(error) };
  }
}
