/**
 * **成员运行时槽**（G7，硬切 C6-4；C8-4 由外部运行时插件贡献 `local-cli`）。
 *
 * 一位成员的 Agent 档案指定由某种外部运行方式执行时（今天只有本机命令行 `local-cli`），本插件
 * 不自己起进程：它把任务交给向本槽贡献了同一 `kind` 的插件。内置运行方式与远程 A2A 由本插件
 * 自己承担，不经本槽。
 *
 * 契约要点：
 *  - 槽 id `@topos/plugin-team.member-runtimes`，`cardinality: many`、进程级；贡献方在 manifest
 *    `consumedSlots` 里声明本槽，再以 `consumed-slot` 贡献交出 {@link MemberRuntimeContribution}。
 *  - 同一 `kind` 有多个贡献时**一律不选**（fail-closed，不按注册顺序裁决），成员当场失败并说明原因。
 *  - 贡献只拿到这一次任务需要的事实（档案上的运行方式、工作目录、权限档位、所属会话），不拿团队
 *    配置、黑板或名册；结论与失败原因由本插件写回工作项与黑板。
 *  - 没有任何插件贡献该 `kind` 时成员失败，原因说清「执行这类成员的插件未启用」。
 */

/** 槽 id。 */
export const MEMBER_RUNTIMES_SLOT = '@topos/plugin-team.member-runtimes';

/** 一次成员任务交给运行时的事实。 */
export interface MemberRuntimeTask {
  /** 档案（这位成员用的那一份 Agent 配置）上与运行方式有关的几格。 */
  readonly profile: {
    readonly id: string;
    readonly displayName: string;
    readonly provider: string;
    readonly command?: string | undefined;
    readonly model?: string | undefined;
    readonly effort?: string | undefined;
  };
  /** 交给它的任务原文。 */
  readonly text: string;
  /** 工作目录（档案指定的，缺省为工作区根）。 */
  readonly project: string;
  /** 权限档位与工作目录之外够得着的目录。 */
  readonly access: {
    readonly level: 'read-only' | 'workspace-write' | 'full';
    readonly extraDirs?: readonly string[] | undefined;
  };
  /** 成员名（团里的位置）。 */
  readonly member: string;
  /** 这次任务挂在哪条会话、哪个工作区下（运行时据它归属、取消与留痕）。 */
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly signal: AbortSignal;
  /** 运行时还在跑时报一句它此刻在做什么（给界面，不进团长上下文）。 */
  readonly onProgress?: ((note: string) => void) | undefined;
}

export interface MemberRuntimeOutcome {
  /** `completed` 即成功；其余一律按失败处理。 */
  readonly status: string;
  readonly text: string;
  readonly error?: string | undefined;
}

export interface MemberRuntimeContribution {
  /** 承担哪一种运行方式（与 Agent 档案的 `runtime.kind` 相同，例如 `local-cli`）。 */
  readonly kind: string;
  run(task: MemberRuntimeTask): Promise<MemberRuntimeOutcome>;
}

export function memberRuntimeContribution(
  contribution: MemberRuntimeContribution,
): MemberRuntimeContribution {
  return Object.freeze(contribution);
}

function isContribution(value: unknown): value is MemberRuntimeContribution {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Partial<MemberRuntimeContribution>).kind === 'string' &&
    typeof (value as Partial<MemberRuntimeContribution>).run === 'function'
  );
}

/** 槽租约的最小形状（`PluginExtensionSlotAccess.consumers` 的元素）。 */
interface SlotLease {
  readonly owner: { readonly id: string };
  value(): unknown;
}

export type MemberRuntimeLookup =
  | {
      readonly status: 'found';
      readonly ownerId: string;
      readonly runtime: MemberRuntimeContribution;
    }
  | { readonly status: 'missing' }
  | { readonly status: 'ambiguous'; readonly ownerIds: readonly string[] };

/** 从槽里找承担 `kind` 的那一个贡献；两个以上即「有歧义」，一个都不选。 */
export function memberRuntimeOf(leases: readonly SlotLease[], kind: string): MemberRuntimeLookup {
  const matched = leases.flatMap((lease) => {
    const value = lease.value();
    return isContribution(value) && value.kind === kind
      ? [{ ownerId: lease.owner.id, runtime: value }]
      : [];
  });
  if (matched.length === 0) {
    return { status: 'missing' };
  }
  if (matched.length > 1) {
    return { status: 'ambiguous', ownerIds: matched.map((one) => one.ownerId) };
  }
  const [only] = matched;
  return { status: 'found', ownerId: only!.ownerId, runtime: only!.runtime };
}
