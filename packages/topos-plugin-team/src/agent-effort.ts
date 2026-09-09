/**
 * 思考等级：**取值全集，以及每种运行方式真正支持的那一段。**
 *
 * ## 为什么单独一个模块
 *
 * 它的消费者有两个：落盘那一侧（`agent-profile.ts`，跑在 node 上）与创建 Agent 的表单
 * （`surface/AgentEditor.tsx`，跑在 webview 里）。表单直接从 `agent-profile.ts` 取的话，
 * 会顺着它的 `@topos/core` 依赖把整个 node 端拖进浏览器——实测现象是预览页整页空白，
 * 控制台一句「Module "node:path" has been externalized for browser compatibility」。
 *
 * 这里只依赖运行方式的**类型**（编译期擦掉），因此没有运行期依赖边。
 */
import type { AgentRuntime } from './agent-profile.js';

/**
 * 思考等级的**全集**。两家命令行各支持其中一段，交集由 {@link effortsFor} 给。
 *
 * 是闭集不是自由文本：收下一个认不出的值，得到的是一个保存得进去、命令行却静默忽略
 * 或直接报错的设置——而用户以为自己设好了。
 */
export const AGENT_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type AgentEffort = (typeof AGENT_EFFORTS)[number];

/**
 * 某个运行方式**真正支持**的思考等级。
 *
 * - Claude Code：`--effort low|medium|high|xhigh|max`
 * - Codex：`-c model_reasoning_effort=low|medium|high`（没有后两档）
 * - 内置运行时：**一档都不给**——它与主对话共用同一份模型配置，档案上写一个等级
 *   没有任何一处会读它。
 *
 * 界面据它裁下拉，保存那一侧据它拒收（`parseAgentProfile`）。两边同一份表，
 * 不会出现"界面选得出、落盘被拒"或反过来。
 */
export function effortsFor(runtime: AgentRuntime): readonly AgentEffort[] {
  if (runtime.kind !== 'local-cli') {
    return [];
  }
  return runtime.provider === 'codex' ? ['low', 'medium', 'high'] : AGENT_EFFORTS;
}
