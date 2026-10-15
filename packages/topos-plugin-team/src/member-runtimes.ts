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
 *  - **召唤接管**（C8-4）：用户在对话里召唤一位由这类运行方式执行的自建 Agent 时，本插件经可选的
 *    `adoptSession` 把整条会话交给贡献者接管（此后每一句由它认领执行），换走或取消召唤时以
 *    `profile: undefined` 收回。贡献者负责自己的绑定、留痕与在飞任务；落定召唤经 `commit`。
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
  /**
   * 归并键（这件活的工作项标识，不透明串）：运行时为这次任务呈现的过程帧原样带上它
   * （`present()` 的 `correlation.key`），本插件据它把帧并入那位成员的卡片。
   */
  readonly correlationKey?: string | undefined;
  /**
   * 结构化过程流（执行导轨 B1）：运行时把这一次任务的过程条目只交到这里，每一条带回
   * `correlationKey`。不给即运行时不交过程（成员卡只有身份、指令、结论与原因）。
   */
  readonly onActivity?: ((activity: MemberRuntimeActivity) => void) | undefined;
}

/**
 * 运行时交回的一条**过程条目**（执行导轨 B1，design §23.22）：成员执行的段落、工具步骤与状态。
 * 本插件把它们并进那位成员的卡，在自己的界面里画执行导轨——运行时自己不再把这些过程画到团长
 * 对话的顶层。
 */
export type MemberRuntimeActivityEntry =
  /** 一段话：`replace` 为真即整段替换同 `id` 的那一段，否则追加；`done` 即这一段说完了。 */
  | {
      readonly kind: 'text';
      readonly id: string;
      readonly text: string;
      readonly replace: boolean;
      readonly done: boolean;
      readonly thinking?: true | undefined;
    }
  /**
   * 一个工具步骤的一帧（`tool.pending` / `tool.started` / `tool.progress` / `tool.finished` 原样）：
   * 本插件按与转录同一份折法（`@topos/ui` 的 `tool-row`）把同 `id` 的帧折成一行。
   */
  | {
      readonly kind: 'tool';
      readonly id: string;
      readonly frame: Readonly<Record<string, unknown>>;
    }
  | { readonly kind: 'status'; readonly text: string; readonly level: 'info' | 'warn' };

export interface MemberRuntimeActivity {
  /** 归并键：原样是 {@link MemberRuntimeTask.correlationKey}；对不上的条目本插件一律不收。 */
  readonly key: string;
  readonly entry: MemberRuntimeActivityEntry;
}

export interface MemberRuntimeOutcome {
  /** `completed` 即成功；其余一律按失败处理。 */
  readonly status: string;
  readonly text: string;
  readonly error?: string | undefined;
}

/** 召唤接管时交给运行时的那一位（档案上与运行方式和行为有关的几格）。 */
export interface MemberRuntimeSessionProfile {
  readonly id: string;
  readonly displayName: string;
  readonly provider: string;
  readonly command?: string | undefined;
  /** 档案指定的工作目录；缺省由运行时取 `workspaceRoot`。 */
  readonly workdir?: string | undefined;
  /** 这一位的行为指令：外部运行时收不到本仓的系统提示词，只能随任务正文送过去。 */
  readonly instructions: string;
}

/** 一次召唤改选里交给运行时的事实。 */
export interface MemberRuntimeSessionRequest {
  readonly workspaceId: string;
  readonly workspaceRoot: string;
  readonly sessionId: string;
  /** 由它接管的那一位；`undefined` 即本会话不再由它接管（解绑并停下在飞的任务）。 */
  readonly profile?: MemberRuntimeSessionProfile | undefined;
  /** 落定这次召唤改选，恰好调一次；抛错时运行时负责撤回自己在调用前做的事。 */
  commit(): Promise<void>;
}

export interface MemberRuntimeContribution {
  /** 承担哪一种运行方式（与 Agent 档案的 `runtime.kind` 相同，例如 `local-cli`）。 */
  readonly kind: string;
  run(task: MemberRuntimeTask): Promise<MemberRuntimeOutcome>;
  /** 召唤接管（可选）：不实现即这类运行方式召唤不进对话。 */
  adoptSession?(request: MemberRuntimeSessionRequest): Promise<void>;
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

/** 槽上全部实现了召唤接管的贡献（收回时每一个都要问到）。 */
export function sessionRuntimesOf(
  leases: readonly SlotLease[],
): readonly { readonly ownerId: string; readonly runtime: MemberRuntimeContribution }[] {
  return leases.flatMap((lease) => {
    const value = lease.value();
    return isContribution(value) && typeof value.adoptSession === 'function'
      ? [{ ownerId: lease.owner.id, runtime: value }]
      : [];
  });
}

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
