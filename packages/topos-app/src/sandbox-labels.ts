/**
 * **执行权限那几档在界面上叫什么。全仓只有这一份。**
 *
 * ## 为什么要有这个文件
 *
 * 同一个档位此前在三处各有一个名字：输入框的盾牌菜单写「仅工作区」、定时任务编辑页
 * 写「工作区内可写」、定时任务列表卡片写「可写入工作区」。用户在编辑页选定一档、
 * 回到列表看到另一个词、去对话框里又看到第三个——他没有任何办法判断这三处说的是不是
 * 同一件事，而三份实现各自都"对"，没有任何一处会报错。
 *
 * 谁要显示档位名就引这里。**别在别处再写一遍**——那正是这个病当初长出来的方式。
 *
 * ## 「可写入工作区」而不是「仅工作区」「工作区内可写」
 *
 * 后两个都在说一件**代码并不保证**的事。交互档下 `workspace-write` 放行的是整个主目录
 * （`node/writable-roots.ts` 在非 Windows 上返回 `[homedir]`）；即便是被收窄过的自动化
 * 运行（core 的 `narrowPolicyForAutomation`），可写的也是"工作区 **加上**系统临时目录"
 * ——`automation-draft.ts` 那一档自己的说明就逐字写着这一条。「仅」与「内」都是**边界**
 * 断言，而这一档给的是**能力**：它写得进工作区，不等于它只写得进工作区。
 *
 * 一个短两个字、但会让用户以为无人值守的任务动不了工作区以外任何东西的名字，
 * 在这一格上是最不该省的地方。
 *
 * 三档连起来读也正好是一条递进：**只读 → 可写入工作区 → 完全访问**。
 *
 * ## 措辞在包外还有一处
 *
 * 宿主 `automation/task-doc.ts` 那句"请改为……"里也念着这两个词。它不归这里管
 * （界面依赖不到宿主，两者之间只有 JSON-RPC），**只能靠两边说同一个词**——
 * 改这份表时那一处要一起改。
 */
import type { SandboxChoice } from './slash.js';

export const SANDBOX_MODE_LABELS: Record<SandboxChoice, string> = {
  'read-only': '只读',
  'workspace-write': '可写入工作区',
  /**
   * **这一档只有输入框那个菜单摆得出来。** 定时任务里它不是一个选项：那一档不经沙箱
   * 接缝，而无人值守时没有人能当场点头（理由写在 `automation-draft.ts` 的
   * `AUTOMATION_APPROVED_MODES` 上）。名字仍然放在这里，是因为"这几档叫什么"
   * 只该有一张表。
   */
  'danger-full-access': '完全访问',
};

export function sandboxModeLabelOf(mode: SandboxChoice): string {
  return SANDBOX_MODE_LABELS[mode];
}
