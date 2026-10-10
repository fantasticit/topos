/**
 * **向团队插件的成员运行时槽贡献 `local-cli`**（G7；硬切 C6-4 自宿主 `member-external-delegate.ts`
 * 迁入）。一位成员的 Agent 档案指定由本机命令行执行时，团队插件把任务交给这里：本插件按自己的
 * 任务模型派出（按对话交付，成员的消息、用量与执行卡落进团长的对话流），等它收场后交回结论。
 *
 * 契约由团队插件定义（`@topos/plugin-team` 的 `member-runtimes.ts`）；这里只按结构对齐，不依赖它的包。
 */
import type { MemberActivitySink } from './member-activity.js';
import type { ExternalHostFacade } from './node/host-runtime.js';
import type { ExternalSummonPorts } from './plugin-lifecycle.js';
import { adoptExternalSummonSession, type ExternalSummonRequest } from './summon-session.js';
import { PROVIDER_CAPABILITIES } from './provider-capabilities.js';
import type { ExternalProvider } from './ports.js';

/** 团队插件的成员运行时槽 id。 */
export const TEAM_MEMBER_RUNTIMES_SLOT = '@topos/plugin-team.member-runtimes';

interface MemberRuntimeTask {
  readonly profile: {
    readonly id: string;
    readonly displayName: string;
    readonly provider: string;
    readonly command?: string | undefined;
    readonly model?: string | undefined;
    readonly effort?: string | undefined;
  };
  readonly text: string;
  readonly project: string;
  readonly access: {
    readonly level: 'read-only' | 'workspace-write' | 'full';
    readonly extraDirs?: readonly string[] | undefined;
  };
  readonly member: string;
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly signal: AbortSignal;
  readonly onProgress?: ((note: string) => void) | undefined;
  /** 归并键：本插件为这次任务呈现的帧原样带上它（`correlation.key`），平台与本插件都不解释。 */
  readonly correlationKey?: string | undefined;
  /** 结构化过程流（执行导轨 B1）：成员执行的段落、工具步骤与状态只交给这里。 */
  readonly onActivity?: MemberActivitySink | undefined;
}

/**
 * `local-cli` 运行时。`runtime()` 取当前打开的用户作用域的运行时门面；取不到即这条执行通道
 * 不可用（例如还没有用户作用域），当场如实报错，不退回别的执行方式。
 *
 * 另交召唤接管 `adoptSession`（C8-4）：用户召唤一位由本机命令行执行的 Agent 时整条会话绑给本插件，
 * 换走或取消召唤时解绑（`summon-session.ts`）。
 */
export function externalMemberRuntime(
  runtime: () => ExternalHostFacade | undefined,
  summonPorts: () => ExternalSummonPorts | undefined = () => undefined,
) {
  return Object.freeze({
    kind: 'local-cli',
    adoptSession: (request: ExternalSummonRequest) =>
      adoptExternalSummonSession(summonPorts(), request),
    async run(task: MemberRuntimeTask) {
      const facade = runtime();
      if (facade === undefined) {
        throw new Error('外部 Agent 运行时尚未就绪，无法执行这位成员的任务。');
      }
      if (!Object.hasOwn(PROVIDER_CAPABILITIES, task.profile.provider)) {
        throw new Error(`不认识的本机运行时：${task.profile.provider}`);
      }
      return facade.memberTaskRunner(
        task.sessionId,
        task.workspaceId,
      )({
        profile: {
          id: task.profile.id,
          name: task.profile.displayName,
          provider: task.profile.provider as ExternalProvider,
          command: task.profile.command ?? '',
          enabled: true,
          ...(task.profile.model === undefined ? {} : { model: task.profile.model }),
          ...(task.profile.effort === undefined ? {} : { effort: task.profile.effort }),
        },
        text: task.text,
        project: task.project,
        access: {
          level: task.access.level,
          ...(task.access.extraDirs === undefined ? {} : { extraDirs: [...task.access.extraDirs] }),
        },
        member: task.member,
        // **按对话交付**：成员的消息、用量与执行卡因此直接落进团长的对话流。
        delivery: 'conversation',
        signal: task.signal,
        ...(task.onProgress === undefined ? {} : { onProgress: task.onProgress }),
        ...(task.correlationKey === undefined ? {} : { correlationKey: task.correlationKey }),
        ...(task.onActivity === undefined ? {} : { onActivity: task.onActivity }),
      });
    },
  });
}
