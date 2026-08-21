/**
 * **整轮停了之后跟的那句"该怎么办"，按病因分流。**
 *
 * ## 从前只有一个判据，而它不够分
 *
 * 这条帧从前的触发条件是「运行错误码 === `TOOL_EXECUTION_IMPOSSIBLE`」，随后一律发
 * 沙箱那段话。问题在于**那个运行错误码是一整族 never-ran 共用的**：循环选它的意思
 * 只是「有工具根本没能执行」（`loop/failure.ts` 的 `TOOL_FAILURE_CLASSIFICATION`），
 * `sandbox-unavailable` 与 `launch-failed` 落进的是同一个码。
 *
 * 于是沙箱根不在盘上的时候，用户在转录里读到的是「macOS 上走的是 seatbelt……二进制
 * 不在预期位置或被安全策略拦住了」——**一个字都没提工作目录**，而他要做的事其实是
 * 去看那个文件夹还在不在。那正是 `sandbox-root.ts` 开头痛斥的那类指错方向的线索，
 * 只是把"去查 PATH"换成了"去查沙箱后端"。
 *
 * ## 分流靠工具码，而那张表已经有人写好了
 *
 * `@topos/doctor` 的 `attributeRunFailure` 吃的正是「运行错误码 + 这次运行里的工具
 * 错误码」，吐的是根因码；`failureRemedyOf` 再把根因码说成人话。**本模块一句措辞都
 * 不新写**：两处各写一份的下场是同一台机器上命令行与桌面教用户做不同的事，
 * 而 `sandbox-remedy.ts` 的注释已经为这条付过一次学费。
 *
 * 按平台分叉的那一段（`sandboxRemedyOf`）仍留在宿主——它是**部署方的知识**，
 * doctor 那张表因此只立一个 `needsPlatformSandboxRemedy` 让消费者接上去。
 *
 * ## 为什么要攒工具码
 *
 * `run.finished` 自己说不出是哪一种 never-ran，那个证据在更早的 `tool.finished` 上
 * （`error.code` 就是 `ToolErrorCode`）。所以这里跟着事件流攒一份，`run.started`
 * 清一次——一个运行的证据不该被算进下一个运行。
 */
import type { AgentEvent } from '@topos/core';
import { attributeRunFailure, failureRemedyOf } from '@topos/doctor';

import { sandboxRemedyOf } from './sandbox-remedy.js';

/**
 * 触发这条帧的运行错误码。
 *
 * **仍然只认这一个**，与改动前一字不差：别的收场方式（被掐、轮数用尽、模型调用失败）
 * 在转录里各有各的表达，这条帧一旦对它们也开口，用户每次中止都会多收一段说教。
 * 分流改的是"说什么"，不是"什么时候说"。
 */
const TRIGGER_RUN_ERROR = 'TOOL_EXECUTION_IMPOSSIBLE';

function runErrorCodeOf(event: AgentEvent): string | undefined {
  if (event.type !== 'run.finished') {
    return undefined;
  }
  const code = (event as { error?: { code?: unknown } }).error?.code;
  return typeof code === 'string' ? code : undefined;
}

function toolErrorCodeOf(event: AgentEvent): string | undefined {
  if (event.type !== 'tool.finished') {
    return undefined;
  }
  const code = (event as { error?: { code?: unknown } }).error?.code;
  return typeof code === 'string' ? code : undefined;
}

/**
 * 一次运行的跟踪器：喂事件，在该说话的那一帧上回一句话，其余时候回 `undefined`。
 *
 * 做成有状态的闭包而不是纯函数，是因为**证据与结论不在同一条事件上**：工具码在
 * `tool.finished`，而该不该说话要等 `run.finished`。每个 driver 各自建一个，
 * 状态因此不跨会话。
 */
export function createRunRemedy(): (event: AgentEvent) => string | undefined {
  let toolErrorCodes: string[] = [];
  return (event) => {
    if (event.type === 'run.started') {
      toolErrorCodes = [];
      return undefined;
    }
    const toolCode = toolErrorCodeOf(event);
    if (toolCode !== undefined) {
      toolErrorCodes.push(toolCode);
      return undefined;
    }
    if (runErrorCodeOf(event) !== TRIGGER_RUN_ERROR) {
      return undefined;
    }
    const attribution = attributeRunFailure({
      status: 'error',
      errorCode: TRIGGER_RUN_ERROR,
      toolErrorCodes,
    });
    toolErrorCodes = [];
    return attribution === undefined ? undefined : sayOf(attribution);
  };
}

/** 把归因说成一段话：发生了什么 + 逐条的下一步 +（要的话）按平台分叉的那一段。 */
function sayOf(attribution: Parameters<typeof failureRemedyOf>[0]): string {
  const remedy = failureRemedyOf(attribution);
  return [
    remedy.what,
    ...remedy.next,
    ...(remedy.needsPlatformSandboxRemedy ? [sandboxRemedyOf()] : []),
  ].join('\n');
}
