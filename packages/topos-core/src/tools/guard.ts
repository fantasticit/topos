/**
 * 工具面的两道守卫：**空间边界**与**执行完整性**。
 *
 * 放在一起，是因为它们回答的是同一个问题的两半——「这次操作真的被限制住了吗」。
 * 一个管路径，一个管沙箱报告的事实。
 */
import type { ConfinedArgv, SandboxEnforcement } from '../exec/sandbox.js';
import { SANDBOX_ENFORCEMENTS } from '../exec/sandbox.js';
import { WorkspaceBoundaryError } from '../scope/errors.js';
import { resolveWithinWorkspace } from '../scope/paths.js';

import { ToolConfigError, toolFailure, type ToolContext, type ToolResult } from './types.js';

export type PathGuardOutcome =
  | { readonly kind: 'ok'; readonly path: string }
  | { readonly kind: 'rejected'; readonly result: ToolResult };

/**
 * 在工作区内解析一个路径。
 *
 * **判定逻辑一行都不在这里重写**，直接用 `scope/paths.ts` 的
 * `resolveWithinWorkspace`（先 realpath 再词法规范化）——沙箱策略用的是同一个函数。
 * 工具面另写一套边界检查，两套判定必然漂移，而漂移的表现是「某种写法能穿出去」。
 *
 * 拒绝理由里**不带**解析后的真实路径：越界路径的真实归宿本身就是工作区之外的
 * 信息，回给模型等于用错误消息做了一次目录探测。
 */
export function guardWorkspacePath(context: ToolContext, requested: unknown): PathGuardOutcome {
  if (typeof requested !== 'string' || requested.trim() === '') {
    return {
      kind: 'rejected',
      result: toolFailure('invalid-input', 'path 必须是非空字符串。'),
    };
  }
  try {
    return {
      kind: 'ok',
      path: resolveWithinWorkspace(context.policy.workspaceRoot, requested, context.resolver),
    };
  } catch (error) {
    if (error instanceof WorkspaceBoundaryError) {
      return {
        kind: 'rejected',
        result: toolFailure(
          'path-outside-workspace',
          `路径 ${requested} 解析后落在工作区根之外，已拒绝。` +
            '工具只能访问工作区内的文件；需要工作区之外的内容请让用户把它带进工作区。',
        ),
      };
    }
    return {
      kind: 'rejected',
      result: toolFailure('invalid-input', `路径无法解析：${messageOf(error)}`),
    };
  }
}

/**
 * 校验调用方声明的执行完整性要求（tasks 5.10）。
 *
 * **刻意没有缺省值**。缺省成 `partial` 等于替部署方选了「接受降级」；缺省成 `full`
 * 会让 Windows 上任何一条命令都跑不了（该后端恒为 `partial`）。两个缺省都是库替
 * 部署方做的安全决定，而这种决定必须是显式的。
 */
export function assertEnforcementRequirement(value: unknown): SandboxEnforcement {
  if (typeof value !== 'string' || !SANDBOX_ENFORCEMENTS.includes(value as SandboxEnforcement)) {
    throw new ToolConfigError(
      `requiredEnforcement 必须是 ${SANDBOX_ENFORCEMENTS.join(' / ')} 之一，收到：${String(value)}。` +
        '它没有缺省值：接受降级还是要求绝对边界，是部署方的安全决定，不该由库替它选。',
    );
  }
  return value as SandboxEnforcement;
}

/**
 * **消费者对沙箱执行完整性的核对**（`topos-sandbox` D3、tasks 5.10）。
 *
 * 接缝只能**报告**事实，没有任何机制阻止调用方无视 `partial` 照跑不误——
 * 这一层就是那个「阻止」。返回非 `undefined` 即表示本次执行必须被拒绝，
 * 且**调用方必须在启动进程之前调用它**：核对发生在启动之后就什么都没挡住。
 */
export function checkEnforcement(
  confined: ConfinedArgv,
  required: SandboxEnforcement,
): ToolResult | undefined {
  if (required === 'partial' || confined.enforcement === 'full') {
    return undefined;
  }
  return toolFailure(
    'enforcement-insufficient',
    `后端 ${confined.backend} 报告的执行完整性为 ${confined.enforcement}，` +
      `而本次调用要求 ${required}：该执行已被拒绝，进程未启动。` +
      'partial 表示当前后端或内核 ABI 只能管住所承诺效果的一个子集，' +
      '把它当作 full 使用，边界就只是「多数情况成立」。',
  );
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
