/**
 * 把产物导出到工作区之外（`topos-artifacts` design D11）。
 *
 * 与 `artifact_read`（取回**到工作区内**）分成两件事，因为它们跨的边界不同：
 * 取回是往自己家里写，导出是**穿过工作区根**。后者要走审批的既有四态，
 * 拒绝则一个字节都不落盘。
 *
 * ## 边界判定为什么留在这里，而不是交给部署方的 `BoundaryGuard`
 *
 * 「哪些路径算越界」通常是部署方的事（design D7：库不自带默认边界表）。
 * 但这一处是例外，且例外只有这一处：**工作区根是核心自己定义的东西**——
 * 沙箱用它、工具面用它、取回用它。把这次判定外包出去，等于允许某个部署因为
 * 忘了登记一条规则而让"导出到任意路径"变成不需要过问的操作，
 * 而那正是 D11 唯一要拦的动作。
 *
 * 因此本函数**自带判定、借用机器**：闸门（超时判拒、通道故障判拒、参数冻结、
 * 四态区分）一行都不重写，只把"这次越没越界"这一个答案喂给它。
 */
import type { PathOutsideViolation } from '../protocol/requests.js';
import { containsPath, resolveRealPath, type PathResolver } from '../scope/paths.js';
import { createApprovalGate } from '../security/approval.js';
import type { ApprovalOutcome, PermissionResponder } from '../security/types.js';
import type { TimeoutSeam } from '../security/deadline.js';
import type { WorkspaceFs } from '../tools/ports.js';

import type { ArtifactId } from './types.js';

/** 导出用到的资料库能力。按消费者需要裁剪，不引入整份接口。 */
export interface ArtifactExportLibrary {
  fetch(id: ArtifactId): Promise<Uint8Array>;
}

export interface ArtifactExportDeps {
  readonly library: ArtifactExportLibrary;
  /** 落盘端口。**路径已过本函数的判定**，端口自己不做检查。 */
  readonly fs: Pick<WorkspaceFs, 'writeBytes'>;
  readonly resolver: PathResolver;
  /** 工作区根，即这次判定的边界。 */
  readonly workspaceRoot: string;
  /**
   * 宿主的权限应答通道。
   *
   * **不给即没有通道**：结局是 `unavailable`，导出不发生。这不是"用户拒绝"——
   * 调用方可以对二者采取不同策略，但**都不会落盘**。
   */
  readonly permission?: PermissionResponder | undefined;
  readonly timeoutMs?: number | undefined;
  readonly timer?: TimeoutSeam | undefined;
  readonly signal?: AbortSignal | undefined;
  /** 审批标识的来源，注入以便测试确定复现。 */
  readonly ids?: (() => string) | undefined;
}

export interface ArtifactExportInput {
  readonly id: ArtifactId;
  /** 目标路径。相对路径以工作区根为基准；绝对路径同样要过判定。 */
  readonly destination: string;
  /** 触发本次导出的工具调用标识，供界面把审批挂在对应的卡片上。 */
  readonly callId?: string | undefined;
}

export type ArtifactExportOutcome =
  | {
      readonly kind: 'exported';
      /** 解析后的真实落盘路径。 */
      readonly path: string;
      readonly bytes: number;
      /** 越界导出时的审批裁决；没越界时缺省。 */
      readonly approval: ApprovalOutcome | undefined;
    }
  | {
      readonly kind: 'denied';
      readonly approval: ApprovalOutcome;
      /** 可读原因，可直接回给模型或界面。 */
      readonly reason: string;
      readonly violation: PathOutsideViolation;
    };

/** 导出这个动作在审批面前的名字。固定值——界面据它认出"这是一次导出"。 */
export const ARTIFACT_EXPORT_ACTION = 'artifact_export';

/** 落在工作区之外即构成一次越界；落在里面返回 `undefined`（本就无需过问）。 */
function violationOf(
  workspaceRoot: string,
  requested: string,
  resolved: string,
): PathOutsideViolation | undefined {
  if (containsPath(workspaceRoot, resolved)) {
    return undefined;
  }
  return {
    kind: 'path.outside',
    // 呈现给用户的是**他给的那个路径**，不是解析后的真实路径：后者可能把一条
    // 软链的目标暴露出来，而审批框是要给人看的。
    path: requested,
    workspaceRoot,
    access: 'write',
    // 这是我们的规则判定出来的越界，不是内核拦下的事实——问用户是有意义的。
    enforcedBy: 'policy',
  };
}

function absoluteOf(workspaceRoot: string, requested: string, resolver: PathResolver): string {
  const rooted = requested.startsWith('/') || /^[A-Za-z]:[\\/]/.test(requested);
  return resolveRealPath(rooted ? requested : `${workspaceRoot}/${requested}`, resolver);
}

/**
 * 导出一件产物。
 *
 * 顺序是有意的：**先审批，后取内容**。反过来即便最终被拒，一份可能很大的产物
 * 也已经被读进内存了；更要紧的是，那会让"拒绝"与"没拒绝"在存储侧留下同样的痕迹。
 */
export async function exportArtifact(
  deps: ArtifactExportDeps,
  input: ArtifactExportInput,
): Promise<ArtifactExportOutcome> {
  const root = resolveRealPath(deps.workspaceRoot, deps.resolver);
  const resolved = absoluteOf(root, input.destination, deps.resolver);
  const violation = violationOf(root, input.destination, resolved);

  // 闸门的机器（超时判拒、通道故障判拒、参数冻结、四态区分）一行都不重写，
  // 只把"这次越没越界"这一个答案喂给它。
  const gate = createApprovalGate({
    guard: () => violation,
    ...(deps.permission === undefined ? {} : { permission: deps.permission }),
    ...(deps.timeoutMs === undefined ? {} : { timeoutMs: deps.timeoutMs }),
    ...(deps.timer === undefined ? {} : { timer: deps.timer }),
    ...(deps.signal === undefined ? {} : { signal: deps.signal }),
    ...(deps.ids === undefined ? {} : { ids: deps.ids }),
  });
  const approval = await gate.authorize({
    callId: input.callId ?? ARTIFACT_EXPORT_ACTION,
    toolName: ARTIFACT_EXPORT_ACTION,
    input: { id: input.id, destination: input.destination, resolved },
  });

  if (approval.decision !== 'allowed-once') {
    // violation 必然有值：没越界时闸门只会给 allowed-once。
    return {
      kind: 'denied',
      approval,
      reason: approval.reason,
      violation: violation as PathOutsideViolation,
    };
  }

  const content = await deps.library.fetch(input.id);
  await deps.fs.writeBytes(resolved, content);
  return {
    kind: 'exported',
    path: resolved,
    bytes: content.byteLength,
    approval: violation === undefined ? undefined : approval,
  };
}
