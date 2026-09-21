/**
 * **召唤一位外部运行方式的自建 Agent 时，这条会话真的跑到那个运行时上去。**
 *
 * ## 它推翻的那条裁决
 *
 * `openspec/changes/topos-agent-identity/design.md` 的 D10 原本写着：外部运行方式
 * （本机命令行 / 远程服务）的自建档案"也照拼人格"，代价是**只有它的 `instructions`
 * 当人格用，运行方式本身不生效**。那条裁决的形态是：用户在「Agent 运行时」里配好了
 * Claude Code、建了一位指名由它执行的 Agent、把它召唤进对话——而每一句话仍旧由主模型
 * 顶着它的人设作答，`claude -p` 一次都没起过。屏幕上没有一处说得出这件事。
 *
 * 用户那句原话是判据：**「任务必须是由指定的 agent 运行时完成」**。于是这一刀把
 * 「人格替换」换成「会话绑定」——绑上之后 `routeExternalInput` 接管，主模型这条路
 * 一次都走不到（`host.ts` 的 `dispatchInput` 第一句就是它）。
 *
 * ## 三种结局，一个都不许是"安静地退回主模型"
 *
 * 1. **内置运行方式**（`runtime.kind === 'topos'`）：一个字不改，人格替换本来就是对的。
 * 2. **本机命令行**且那一档里配着对应的运行时：绑定，此后每一句都在那里跑完。
 * 3. **其余**（运行时没配 / 已停用 / 能力块关着 / 远程 A2A）：**当场拒**，
 *    并按三段式说出下一步（`rules/user-facing-copy.md`）。
 *
 * 第 3 条里"安静退回"是最坏的选项，理由不是洁癖：退回之后用户以为活跑在 Claude Code
 * 上，实际是主模型在演它——两者的产出、能碰的文件、花掉的钱都不是一回事，而**没有任何
 * 一处会报错**。同一条判断 `assertSummonCapable` 为专家团做过一次，这里照抄它的形状。
 *
 * ## 为什么「用哪个运行时」以那一档为准，而不是档案上那行命令
 *
 * 档案上的 `runtime.command` 是**建这位 Agent 那一刻**从「Agent 运行时」那一档抄下来的
 * （`agent-runtime-choices.ts` 的 `runtimeChoicesOf`）。用户后来在那一页把程序路径改了，
 * 档案上那一行就是旧的。认档案的后果是"我在那页明明改好了，它还在用老路径"，
 * 而屏幕上没有一处说得出哪份作数。**那一档是唯一真相**，因此这里按 `provider` 回到
 * 那一档上取当下那一份；命令完全相同的那一条优先，好让同一家配了两条时不乱挑。
 */
import path from 'node:path';

import type { WorkspaceContext } from '@topos/core';
import type { SummonRef } from '@topos/core/protocol';
import {
  bindExternalSession,
  clearExternalBinding,
  readExternalBinding,
  readExternalConfig,
  runExternalSubmissionExclusive,
  type AgentProfile as ExternalRuntimeProfile,
} from '@topos/plugin-external-agent';
import type { AgentProfile, AgentRuntime } from '@topos/plugin-team';
import { createNodeAgentProfileSource } from '@topos/plugin-team/node';

import { LOCAL_AGENT_LABELS } from './agent-delegate.js';
import { readDisabledCapabilities } from './capability-state.js';
import { HostError } from './errors.js';
import { externalRuntimeFor } from './external-agent-runtime.js';
import { externalScopeFor } from './external-agent-scope.js';
import type { ToposHost } from './host.js';
import { capabilityEnabledSet } from './host-capabilities.js';
import { kernelExpertPackagesOf } from './kernel-plugins.js';

/** 「Agent 运行时」那一块在能力清单上的键。界面上它叫「Agent 运行时」。 */
const RUNTIME_CAPABILITY = 'external-agent';

/**
 * 拒绝那句话的**三段**（`rules/user-facing-copy.md`：发生了什么 / 为什么 / 下一步）。
 *
 * 拆成三格而不是一整串，与 `summonNotFoundCopy` 同一条理由：用例守得住"三段都在"
 * 这件事本身，而不必去断具体措辞——`topos/no-presentation-assertion` 明令禁止后者，
 * 且断措辞的用例会把一次正常的措辞改进变成一片红。
 */
export interface SummonRuntimeCopy {
  readonly what: string;
  readonly why: string;
  readonly next: string;
}

export function summonRuntimeMessage(copy: SummonRuntimeCopy): string {
  return `${copy.what}${copy.why}${copy.next}`;
}

/**
 * **外部运行方式那两档**，内置被类型挡在外面。
 *
 * 挡在类型上而不是靠每个函数各判一次：本模块从头到尾只对外部那两档说话，而"内置
 * 那一档在这儿该说什么"根本没有答案——第一版顺手编了一句，里面带着产品名，当场被
 * `brand-name.test.ts` 拦下（宿主的品牌名只许有一处出处）。那条用例拦对了：一个
 * 走不到的分支返回一句看着合理的话，正是最难查的那种错。
 */
type ExternalRuntime = Exclude<AgentRuntime, { kind: 'topos' }>;

/** 拒绝那几句话用得到的全部事实。**不是整份档案**：多交的每一格都是多出来的耦合。 */
export interface ExternalSummonProfile {
  readonly id: string;
  readonly displayName: string;
  readonly instructions: string;
  readonly workdir?: string | undefined;
  readonly runtime: ExternalRuntime;
}

/**
 * 一份档案 → 它的外部运行方式那一面；内置那一档回 `undefined`。
 *
 * **这是本模块唯一的收窄点**，装配那一侧（`summonOf`）也走它：两处各判一次
 * `runtime.kind !== 'topos'` 的话，"哪些算外部"迟早有两个答案。
 */
export function externalRuntimeProfileOf(profile: AgentProfile): ExternalSummonProfile | undefined {
  const runtime = profile.runtime;
  return runtime.kind === 'topos' ? undefined : { ...profile, runtime };
}

/**
 * 这一位指名的运行方式，**说成用户读得懂的那个名字**。
 *
 * 命令路径不进这句话：那是敏感部署细节，与 `memberExecutionOf` 同一条界线。
 */
function runtimeLabelOf(runtime: ExternalRuntime): string {
  return runtime.kind === 'a2a' ? '远程 Agent 服务' : LOCAL_AGENT_LABELS[runtime.provider];
}

/**
 * 「那一档里没有可用的运行时」。
 *
 * **第三段指到的是屏幕上真有的那两级**：左侧一级导航那一格叫「智能体」
 * （`AGENT_COLLABORATION_SURFACE.title`），它左栏「运行环境」下面那一格叫
 * 「Agent 运行时」（`CollaborationPane.tsx` 的 `NavButton`）。写成「插件 → …」的话，
 * 用户会在一个早就不在那里的页面上找一遍。
 */
export function runtimeUnavailableCopy(profile: ExternalSummonProfile): SummonRuntimeCopy {
  const label = runtimeLabelOf(profile.runtime);
  return {
    what: `Agent「${profile.displayName}」的任务由外部运行时执行，当前无法召唤它。`,
    why: `它指定的运行时是「${label}」，而「Agent 运行时」中没有已启用的对应运行时——它可能尚未配置，也可能已被停用。`,
    next: `请打开「智能体」页的「Agent 运行时」，配置并启用「${label}」后重新召唤。`,
  };
}

/** 「Agent 运行时」这一块被关掉了。形状照抄 `assertSummonCapable` 那一句。 */
export function runtimeCapabilityCopy(profile: ExternalSummonProfile): SummonRuntimeCopy {
  return {
    what: `Agent「${profile.displayName}」的任务由外部运行时执行，当前无法召唤它。`,
    why: '「Agent 运行时」这项能力未启用，本会话无法把任务交给它指定的运行时执行。',
    next: '请打开「插件」页的「插件」页签，在「能力」一组中启用「Agent 运行时」后重试。',
  };
}

/**
 * 远程 A2A 这一档**今天召唤不进对话**。
 *
 * 如实说，不糊弄：会话绑定那条路由走的是外部 Agent 插件的执行体池，而那池子里只有
 * 四家本机命令行（`external-agent-runtime.ts` 的 `adaptersOf`），没有 A2A。远程那一位
 * 今天唯一跑得起来的入口是团队成员（`agent-delegate.ts` 的 `a2aDelegate`）。
 *
 * **不退回主模型**：退回的话用户以为任务发给了那个远程服务，而实际是主模型在演它。
 */
export function remoteRuntimeCopy(profile: ExternalSummonProfile): SummonRuntimeCopy {
  return {
    what: `Agent「${profile.displayName}」的任务由远程 Agent 服务执行，当前无法召唤它到对话中。`,
    why: '对话中的每一句都必须交给它指定的运行时执行，而远程 Agent 服务目前只能作为 Agent 小队的成员承接任务。',
    next: '请打开「智能体」页的「Agent 小队」，把它加入一个小队后召唤该小队；若要在对话中直接使用，请改选一位由本机 Agent 运行时执行的 Agent。',
  };
}

function profileDirOf(workspace: WorkspaceContext): string {
  return path.join(workspace.scope.paths.dir, 'agents');
}

/**
 * 这个引用指到的**自建档案**，且它是外部运行方式的那一份；其余一律 `undefined`。
 *
 * **包查不到才问自建这一侧，于是同名时包赢**——与 `summonOf` 和目录那一侧逐字同一条
 * 裁决。不一致的现象是「卡片上写着包里那一位，绑定却绑到自建那一位的运行时上」。
 *
 * 走 `listProfiles()` 而不是点名 `load(id)`：后者对一份写坏的档案抛解析错，用户会在
 * 召唤这条路上撞见一句内部话术。列读得动的那些、其余当它不在——那种情形由
 * `assertSummonable` 那句三段式接住。
 */
export async function externalSummonProfileOf(
  host: ToposHost,
  workspace: WorkspaceContext,
  ref: SummonRef | undefined,
): Promise<ExternalSummonProfile | undefined> {
  if (ref?.kind !== 'expert') {
    return undefined;
  }
  const packages = await kernelExpertPackagesOf(host);
  if (packages.some((one) => one.manifest.id === ref.id)) {
    return undefined;
  }
  const profiles = await createNodeAgentProfileSource({
    dir: profileDirOf(workspace),
  }).listProfiles();
  const profile = profiles.find((one) => one.id === ref.id);
  return profile === undefined ? undefined : externalRuntimeProfileOf(profile);
}

/**
 * 那一档里当下用得上的那一条运行时档案。
 *
 * **命令完全相同的优先，否则退到同一家里第一条启用着的。** 只认命令的话，用户在那一页
 * 改过程序路径之后这一位就再也匹配不上；只认厂家的话，同一家配了两条时挑哪一条说不清。
 */
export function runtimeProfileOf(
  runtimes: readonly ExternalRuntimeProfile[],
  runtime: ExternalRuntime,
): ExternalRuntimeProfile | undefined {
  if (runtime.kind !== 'local-cli') {
    return undefined;
  }
  const provider = runtime.provider;
  const sameProvider = runtimes.filter((one) => one.enabled && one.provider === provider);
  return sameProvider.find((one) => one.command === runtime.command) ?? sameProvider[0];
}

/** 这一位此刻绑得上哪一条运行时；绑不上就按上面那三句之一当场拒。 */
async function resolveRuntime(
  host: ToposHost,
  profile: ExternalSummonProfile,
): Promise<ExternalRuntimeProfile> {
  if (profile.runtime.kind === 'a2a') {
    throw new HostError(
      'SUMMON_RUNTIME_UNSUPPORTED',
      summonRuntimeMessage(remoteRuntimeCopy(profile)),
    );
  }
  const enabled = capabilityEnabledSet({
    env: host.env,
    disabled: await readDisabledCapabilities(host.process.docs),
  });
  if (!enabled.has(RUNTIME_CAPABILITY)) {
    throw new HostError(
      'SUMMON_NEEDS_CAPABILITY',
      summonRuntimeMessage(runtimeCapabilityCopy(profile)),
    );
  }
  const config = await readExternalConfig(host.process.docs);
  const runtime = runtimeProfileOf(config.profiles, profile.runtime);
  if (runtime === undefined) {
    throw new HostError(
      'SUMMON_RUNTIME_UNAVAILABLE',
      summonRuntimeMessage(runtimeUnavailableCopy(profile)),
    );
  }
  return runtime;
}

/**
 * 召唤之前先确认这一位真的跑得起来。**在 `applySummon` 之前调**：落了盘再抛，
 * 这条会话就停在一个界面上挂着芯片、而每一句都报错的状态上。
 */
export async function assertSummonRuntime(
  host: ToposHost,
  workspace: WorkspaceContext,
  ref: SummonRef | undefined,
): Promise<void> {
  const profile = await externalSummonProfileOf(host, workspace, ref);
  if (profile !== undefined) {
    await resolveRuntime(host, profile);
  }
}

/**
 * **这次召唤落定之后，这条会话该绑给谁。**
 *
 * 由 `applySummon` 调，因此四个写入点（`summon.select` / `summon.clear` /
 * `team.select` / 连接器那条 `selectSessionSummon`）自动都覆盖到了。写在调用点上的话，
 * 漏掉一个的现象是"从外部 Agent 换成小队之后，每一句仍旧发给上一位"——而它不报错。
 *
 * ## 同一位重复召唤时不动它
 *
 * 解绑会把 `taskId` 一起丢掉，而外部那一侧的会话续接正是靠它。再选一次同一位
 * 就把上下文清掉，用户看不出发生了什么，只会觉得"它忘了刚才说过的话"。
 */
export async function syncSummonBinding(
  host: ToposHost,
  workspace: WorkspaceContext,
  sessionId: string,
  ref: SummonRef | undefined,
): Promise<void> {
  const scope = externalScopeFor(host, sessionId, workspace.workspaceId);
  if (scope === undefined) {
    return;
  }
  await runExternalSubmissionExclusive(
    host.process.docs,
    scope.userId,
    sessionId,
    scope.workspaceId,
    async () => {
      const profile = await externalSummonProfileOf(host, workspace, ref);
      const existing = await readExternalBinding(host.process.docs, sessionId, scope);
      if (profile === undefined) {
        /*
         * **取消召唤 / 换成小队 / 换成内置运行方式的那一位，都要解绑。**
         *
         * 不解的后果是这条会话永远回不到主模型：`routeExternalInput` 只看绑定在不在，
         * 界面上那枚芯片撤没撤它一个字都读不到。
         */
        await stopBoundTask(host, sessionId, scope.workspaceId, existing?.taskId);
        await clearExternalBinding(host.process.docs, sessionId, scope);
        return;
      }
      const runtime = await resolveRuntime(host, profile);
      const project = profile.workdir ?? workspace.scope.root;
      if (
        existing?.agent === runtime.id &&
        existing.project === project &&
        existing.instructions === profile.instructions &&
        existing.summoned === profile.id
      ) {
        return;
      }
      await stopBoundTask(host, sessionId, scope.workspaceId, existing?.taskId);
      await clearExternalBinding(host.process.docs, sessionId, scope);
      await bindExternalSession(host.process.docs, {
        engine: 'external',
        userId: scope.userId,
        workspaceId: scope.workspaceId,
        sessionId,
        agent: runtime.id,
        project,
        instructions: profile.instructions,
        summoned: profile.id,
      });
      /*
       * **把这次绑定记进会话日志**，与 `configureExternalSession` 同一条事件、同一个位置。
       *
       * 「模型可见即已记录」管的正是这一格：送进那个外部进程的正文是
       * `instructions + 用户这一句`，而前半段不在任何一条用户消息里。它写在这条事件上，
       * 于是整段正文从日志重建得出来，投影不必凭空拼接。
       */
      const context = await externalRuntimeFor(host).openSession(scope.workspaceId, sessionId);
      await context.log.append([
        {
          type: 'extension',
          extType: 'topos.external-agent.binding',
          payload: {
            agent: runtime.id,
            project,
            summoned: profile.id,
            instructions: profile.instructions,
          },
          at: Date.now(),
        },
      ]);
    },
  );
}

/**
 * **装配那一侧兜底的那句话**：这条会话召唤着一位外部运行方式的 Agent，却走到了主模型
 * 这条路上来。
 *
 * 绑上了就走不到这里——`routeExternalInput` 在 `dispatchInput` 的第一句就接管了。
 * 因此走到这里只有一种含义：**这条会话没绑上**（多半是这一刀之前就召唤好的旧会话，
 * 也可能是绑定文档被清掉了）。继续跑下去的结果正是要推翻的那件事：主模型顶着它的
 * 人设作答，而指定的运行时一次都没起过。
 */
export function runtimeNotRoutedCopy(profile: ExternalSummonProfile): SummonRuntimeCopy {
  return {
    what: `本会话召唤的 Agent「${profile.displayName}」的任务由外部运行时执行，当前无法在本对话中继续。`,
    why: '本会话尚未接入它指定的运行时；继续执行会由主对话的模型代为作答，而不是由指定的运行时完成任务。',
    next: '请在输入框的「+ → Agent」中取消召唤后重新召唤这一位；若它指定的运行时尚未配置，请先在「智能体」页的「Agent 运行时」中配置并启用。',
  };
}

/**
 * **解绑之前先把在飞的那条任务掐掉。**
 *
 * 只删账不掐进程的后果是：用户点了「取消召唤」，而那个 `claude -p` 还在他机器上跑着
 * ——改着文件、烧着配额，且它的帧仍旧往这条会话上落，而界面上那枚芯片已经不在了。
 * 进程的主人只有一个，掐它的入口也只能有一个（与 `memberTaskRunnerOf` 里那段同一条）。
 *
 * **掐不动不许把这次取消拖下水**：任务可能已经自己收场了，那时 `cancel` 会抛
 * 「任务已结束」。用户要的是"停下来"，而它已经停了。
 */
async function stopBoundTask(
  host: ToposHost,
  sessionId: string,
  workspaceId: string,
  taskId: string | undefined,
): Promise<void> {
  if (taskId === undefined) {
    return;
  }
  await externalRuntimeFor(host)
    .manager.cancel(taskId, sessionId, workspaceId)
    .catch(() => undefined);
}
