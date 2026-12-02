/**
 * **执行权限那几档在界面上叫什么。全仓只有这一份。**
 *
 * ## 为什么要有这个文件
 *
 * 同一个档位此前在三处各有一个名字：输入框的盾牌菜单写「仅工作区」、插件编辑页
 * 写「工作区内可写」、插件列表卡片写「可写入工作区」。用户在编辑页选定一档、
 * 回到列表看到另一个词、去对话框里又看到第三个——他没有任何办法判断这三处说的是不是
 * 同一件事，而三份实现各自都"对"，没有任何一处会报错。
 *
 * 谁要显示档位名就引这里。**别在别处再写一遍**——那正是这个病当初长出来的方式。
 *
 * ## 「可写入工作区」而不是「仅工作区」「工作区内可写」
 *
 * 后两个都在说一件**代码并不保证**的事。交互档下 `workspace-write` 放行的是整个主目录
 * （`node/writable-roots.ts` 在非 Windows 上返回 `[homedir]`）；即便是被收窄过的无人值守
 * 运行（core 的 `narrowPolicyForUnattended`），可写的也是"工作区 **加上**系统临时目录"。
 * 对应编辑器那一档自己的说明也逐字写着这一条。「仅」与「内」都是**边界**
 * 断言，而这一档给的是**能力**：它写得进工作区，不等于它只写得进工作区。
 *
 * 一个短两个字、但会让用户以为无人值守的任务动不了工作区以外任何东西的名字，
 * 在这一格上是最不该省的地方。
 *
 * 三档连起来读也正好是一条递进：**只读 → 可写入工作区 → 完全访问**。
 *
 * ## 措辞在包外还有一处
 *
 * 宿主的任务文档校验提示里也念着这两个词。它不归这里管
 * （界面依赖不到宿主，两者之间只有 JSON-RPC），**只能靠两边说同一个词**——
 * 改这份表时那一处要一起改。
 */
import type { EnginePermissionChoice, SandboxChoice } from './slash.js';

export const SANDBOX_MODE_LABELS: Record<SandboxChoice, string> = {
  'read-only': '只读',
  'workspace-write': '可写入工作区',
  /**
   * **这一档只有输入框那个菜单摆得出来。** 插件里它不是一个选项：那一档不经沙箱
   * 接缝，而无人值守时没有人能当场点头。名字仍然放在这里，是因为"这几档叫什么"
   * 只该有一张表。
   */
  'danger-full-access': '完全访问',
};

export function sandboxModeLabelOf(mode: SandboxChoice): string {
  return SANDBOX_MODE_LABELS[mode];
}

/**
 * **整会话执行引擎那四档叫什么**（已批准 P01、N03–N05）。只在选中引擎行时出现；主模型那一路
 * 仍用上面那张表，两张表的「只读」是同一个词。
 *
 * 「完全放行」而不是「完全访问」：引擎那一路统一用这个词，连同危险档的确认说明一起
 * （见 `ENGINE_UNRESTRICTED_NOTE`）。
 */
export const ENGINE_PERMISSION_LABELS: Record<EnginePermissionChoice, string> = {
  'read-only': SANDBOX_MODE_LABELS['read-only'],
  'ask-outside': '越界询问',
  'native-auto': '自动',
  full: '完全放行',
};

/** 档位行下方的说明（已批准 N06）。只有「自动」有，其余三档不摆说明。 */
export const ENGINE_PERMISSION_HINTS: Partial<Record<EnginePermissionChoice, string>> = {
  'native-auto': '由本机程序自动审查，必要时仍需确认。',
};

/**
 * 举起「完全放行」确认时的说明：沿用三档菜单危险档的原句，档名统一为「完全放行」。
 *
 * 未举起确认时引擎菜单**不摆**总体说明：三档菜单那句「超出范围时将请求授权」在引擎会话里
 * 要到越界请求接入审批卡之后才成立，在那之前隐藏。
 */
export const ENGINE_UNRESTRICTED_NOTE =
  '完全放行会让命令绕过沙箱：工作区边界不再生效，模型可以修改本机上的任何文件。';

export function enginePermissionLabelOf(level: EnginePermissionChoice): string {
  return ENGINE_PERMISSION_LABELS[level];
}
