import { openHostMcpRuntime } from './managed-mcp-runtime.js';
import { deferMcpSetup } from './mcp-setup-driver.js';
import { randomUUID } from 'node:crypto';
import { thinkingForRun } from './thinking-snapshot.js';

import {
  beginRun,
  createAgent,
  createOpenAITransport,
  openSessionContext,
  UNRESTRICTED_SANDBOX_MODE,
  isSandboxError,
  type AgentConfig,
  type AgentEvent,
  type InputResponder,
  type SandboxMode,
  type Tool,
  type UsageField,
} from '@topos/core';
import {
  mcpBoundaryGuard,
  mcpToolIntegration,
  type McpConfigDoc,
  type McpRuntime,
  type McpRuntimeDiagnostic,
} from '@topos/plugin-mcp';
import {
  buildAgentProcessEnv,
  defaultWritableRootsFor,
  resolveAgentShell,
  type ShellDialect,
} from '@topos/core/deploy';

import { createDesktopBoundary } from './boundary.js';
import { commandCapabilityOf } from './command-capability.js';
import { themesRoot } from '@topos/plugin-app-theme';
import { rateLimiterFor } from './rate-limit-registry.js';
import { createRunRemedy } from './run-remedy.js';
import { runFailureReason, runWasStopped } from './run-outcome.js';
import { drainAfterRun } from './run-queue.js';
import { permissionFrameRequest } from './permission-frame.js';
import { runApprovalPolicy } from './run-approval-policy.js';
import { legacyMcpApprovalRules } from './security-migration.js';

import {
  DEFAULT_RETRYABLE_FAILURE_BUDGET,
  DEFAULT_TOOL_FAILURE_BUDGET,
  DEFAULT_TURN_BUDGET,
  runWiringOf,
} from './run-wiring.js';
import { enabledCapabilitiesOf, hostToolsOf, readHostMcpConfig } from './run-host-tools.js';
import { chatModelDefaultsOf } from './model-defaults.js';

import { type RunDriver, type RunSubmit, type ToposHost } from './host.js';
import { HOST_REQUIRED_ENFORCEMENT } from './types.js';

/**
 * 本宿主给一次运行定的**三份预算**。
 *
 * 三个数放在一起，因为它们回答的是同一个问题——「这次部署愿意让一次运行烧到什么程度」
 * ——而 `@topos/core` 那三个库默认（20 / 12 / 8）刻意保守，理由是库不知道自己被装在
 * 什么场景里。**命令行与桌面各自是那个部署方**，取值与论证写在 `run-wiring.ts` 上。
 *
 * 合成一个常量而不是在装配处摊开三行：那段装配已经贴着函数行数上限，而"某一格被
 * 落下"恰恰是这次改动之前的原样——轮数调到了 3000，失败预算三年没人动过。
 *
 * **导出是为了能被机检咬住。** 本包没有同等成本的行为夹具（另一个组合根有，那边是让
 * 模型连着失败十五次看它被不被掐断），退而求其次的源码扫描只证明得了"这串字还在文件
 * 里"——独立评审实测过：把两份失败预算从这个常量里挪进一个没人用的常量（字面量原样
 * 保留），本包 1693 条全绿。导出之后 `test/tool-failure-budget.test.ts` 断的是这个
 * 对象本身，那次变异当场红。
 *
 * 注释里**不写另一个组合根的包名**：`test/package/layer-boundaries.test.ts` 那道扫描
 * 不区分 import 与注释，而它保守得有道理——两个组合根各自装配，互不引用。
 */
export const RUN_BUDGETS = {
  maxTurns: DEFAULT_TURN_BUDGET,
  maxToolFailures: DEFAULT_TOOL_FAILURE_BUDGET,
  maxRetryableFailures: DEFAULT_RETRYABLE_FAILURE_BUDGET,
} as const;

/**
 * 这次运行受不受 RPM 闸管。
 *
 * **整块不装**（而不是装一个 `rateLimiter: undefined`）：`AgentConfig` 是靠 `...` 展开
 * 一层层传给子代理与成员的，一个显式的 `undefined` 会把上游那个真的闸**覆盖掉**——
 * 而那条展开链正是并发子代理共用同一份额度的唯一途径。
 *
 * 与 `contextConfigOf` 同一形状、同一理由：闸的实例由 `rate-limit-registry` 按
 * 「端点 + 凭证 + 额度」给，这里只负责挂上去。
 */
export function rateLimitConfigOf(
  profile: Parameters<typeof rateLimiterFor>[0],
  apiKey: string,
): { readonly rateLimiter?: NonNullable<AgentConfig['rateLimiter']> } {
  const rateLimiter = rateLimiterFor(profile, apiKey);
  return rateLimiter === undefined ? {} : { rateLimiter };
}

/**
 * 本机沙箱接缝能不能包出一条受限命令行。
 *
 * **只调 `confine`，不起任何进程**：它是纯函数，返回 argv 或抛
 * `SANDBOX_UNAVAILABLE`。用 `read-only` 探——那是最紧的一档，能过它就说明
 * 这条接缝真的接上了。
 */
function sandboxUsable(host: ToposHost, workspaceRoot: string): boolean {
  try {
    host.process.sandbox.confine(['topos-sandbox-probe'], {
      mode: 'read-only',
      workspaceRoot,
    });
    return true;
  } catch (error) {
    /*
     * **只认「本机没有可用后端」这一种。**
     *
     * `confine` 还会抛 `INVALID_WORKSPACE_ROOT`（工作区路径含引号或控制字符）与
     * `INVALID_WRITABLE_ROOT`（本机没临时区）。把它们一并读成"没有沙箱"，用户拿到
     * 的会是一句"去配 `TOPOS_WINDOWS_CONFINE_EXE`"——指向一个与症状无关的东西，
     * 而那正是本轮 `sandbox-remedy.ts` 的改动要消灭的那类归因错误。
     */
    return !isSandboxError(error, 'SANDBOX_UNAVAILABLE');
  }
}

/**
 * 这台机器上**跑命令**要用的三件东西：壳、环境表、装不装 `Bash`
 * （`topos-windows-runnable` D-W1 / D-W4 / D-W5）。
 *
 * 一处算完给三个字段用，而不是散在 `createAgent` 的参数里：它们是同一个判断的
 * 三个面——命令工具装不装取决于壳与沙箱两者，而环境表要把兜底那个壳的落点放进
 * `PATH`。散开写的后果是三者各自漂移，且没有任何测试会红。
 */
function execConfigOf(
  host: ToposHost,
  workspaceRoot: string,
  mode: SandboxMode,
): {
  readonly shell: readonly string[];
  readonly shellDialect: ShellDialect;
  readonly env: Readonly<Record<string, string>>;
  readonly bashTool: boolean;
  readonly notice: string | undefined;
} {
  /*
   * **壳由宿主解析**。不传的后果在 macOS 上看不出来：`createBashTool` 的缺省
   * `/bin/bash` 就在那儿。Windows 上那个文件不存在，于是第一次 Bash 调用
   * `launch-failed` → 分类 `never-ran` → **终止整轮**——与"沙箱没配好"的现象
   * 不可区分，而两者要做的事完全不同。捆绑的 busybox 路径由打包方写进 sidecar
   * 环境（`TOPOS_WINDOWS_SHELL_EXE`），用户想换成真 bash 就配 `TOPOS_SHELL`。
   */
  const shell = resolveAgentShell({ platform: process.platform, env: host.env });
  /*
   * `danger-full-access` 不经沙箱接缝（`topos-sandbox` D2），因此那条模式下
   * 沙箱不可用不构成拦阻——这正是这一档在桌面端唯一说得出的行为差别：
   * 本机没有沙箱后端时，只有它还装得上命令工具。用户选中它要在盾牌菜单里
   * 点两次头（`ComposerPermission`），且每次运行都留一条 `RUN_UNCONFINED`。
   */
  const commands = commandCapabilityOf({
    platform: process.platform,
    sandboxUsable: sandboxUsable(host, workspaceRoot),
    shellFound: shell.found,
    confinable: mode !== 'danger-full-access',
  });
  return {
    shell: shell.argv,
    // 方言跟着解析出来的壳走，不跟着平台走：工具名与描述由它定，而名字必须和
    // 实际讲的语言一致（`topos-windows-runnable` D-W1）。
    shellDialect: shell.dialect,
    /*
     * **受限进程的环境表**：整份宿主环境**减去**名字像凭证的键与自家 `TOPOS_*`
     * 前缀（`topos-sandbox-consent` A7）。此前是反过来的白名单，代价是漏掉的每一个
     * 键都要事后补一段探测，而漏掉的现象从来不是报错——是「命令莫名其妙跑不起来」
     * （Windows 实测：`PATHEXT` 不在名单上，模型调 node 试了五次才成）。
     *
     * **凭证仍然一个都不下发**（`topos-sandbox` D10）：这台机器的宿主环境里真的
     * 躺着 `TOPOS_MODEL_API_KEY`。放开默认不等于放开它。
     *
     * `TOPOS_RUNTIMES` 仍由 `buildAgentProcessEnv` 逐条探出并写进表里，告诉模型
     * 每个运行时解析到哪个文件、或者根本没有（见 `prompts/20-tools.md`）。
     */
    env: buildAgentProcessEnv({ platform: process.platform, env: host.env }),
    bashTool: commands.enabled,
    notice: commands.notice,
  };
}

/**
 * 事件出口：把 agent 事件转成帧，**并在命令跑不了时补一句该怎么办**。
 *
 * core 那句是事实陈述（"本主机上没有可用的沙箱后端"），对运维够用；而这一刻用户
 * 需要的是"去配哪个东西"——那取决于部署，而这里就是部署方。
 *
 * 挂在 `run.finished` 上而不是逐个工具失败上：`sandbox-unavailable` 的分类是
 * `never-ran`，第一次撞上就终止整轮，所以这条帧必然紧随其后，而且只有一条。
 */

function emitMcpDiagnostic(
  host: ToposHost,
  sessionId: string,
  journal: ReturnType<ToposHost['journalOf']>,
  diagnostic: McpRuntimeDiagnostic,
): void {
  host.emitFrame(
    sessionId,
    journal.event({
      type: 'notice',
      level: 'warn',
      code: 'MCP_SERVER_UNAVAILABLE',
      message: `MCP 服务器 ${diagnostic.serverId} 已隔离：${diagnostic.message}`,
    }),
  );
}

function emitMcpDiagnostics(
  host: ToposHost,
  sessionId: string,
  journal: ReturnType<ToposHost['journalOf']>,
  runtime: McpRuntime,
): void {
  for (const diagnostic of runtime.diagnostics) {
    emitMcpDiagnostic(host, sessionId, journal, diagnostic);
  }
}

/**
 * 权限应答通道**装不装**。判据与 `askResponderOf` 是同一个：这次提交带没带预先批准。
 *
 * ## 无人值守：一个应答方都不装
 *
 * `AgentConfig.permission` 缺席时闸门自己就产出 `unavailable` / `no-channel`
 * （`security/approval.ts` 的 `NO_CHANNEL`），而那正是 `applyPreapproval` 唯一认的那一档
 * ——**它必须两条同时成立**（`decision` 与 `cause`），文件头写了为什么：一个活着的应答方
 * 也回得出 `unavailable`，只看 `decision` 就等于把那条宽松策略接到一条活着的通道上。
 *
 * 于是**"装一个恒回 `unavailable` 的应答方"这条路走不通**：那条路给出的成因是
 * `answered`，`applyPreapproval` 照旧不认。这与 `ask` 那一档（D6）看着像、其实不同——
 * 那边的降级由消费者按 `outcome` 自己判，这边的判据钉在闸门的成因上。
 *
 * 在这一档之前应答方是**无条件**装上的：定时任务那条会话没有任何客户端在看，那次挂起
 * 永远不会被应答，闸门于是走 `settleWithin` 的超时那一档，五分钟之后判 `rejected` /
 * `timeout`。**`no-channel` 在定时任务里一次都产生不出来**，`applyPreapproval` 连同
 * 它前面那三道闸在产线上整条够不着。
 *
 * **安全结果一个字没松**：`allowedViolations` 今天恒为空表（`automation/dispatch.ts` 的
 * `preapprovalOf`），因此放行的仍然是零条，最终结局还是不执行。变的只是"多快、以什么
 * 理由"——从"等了五分钟没人答"变成"压根没有人可问"，而后者才是实话。
 *
 * ## 有人在场：照旧
 *
 * 一个字都没动：发帧、把会话置为等输入、挂起等应答，超时仍是五分钟。
 */
function permissionSlotOf(
  host: ToposHost,
  submit: RunSubmit,
  journal: ReturnType<ToposHost['journalOf']>,
): Pick<AgentConfig, 'permission'> {
  if (submit.preapproval !== undefined) {
    return {};
  }
  return { permission: permissionResponder(host, submit.sessionId, journal) };
}

/**
 * 权限应答通道：把一次边界拦截变成界面上一张等着人点的卡片。
 *
 * 抽成具名函数是行数逼出来的，但它本来就该有名字——三件事（发帧、把会话置为
 * 等输入、挂起等应答）缺一不可，而内联在配置字面量里时它看着像一个随手写的回调。
 */
function permissionResponder(
  host: ToposHost,
  sessionId: string,
  journal: ReturnType<ToposHost['journalOf']>,
): NonNullable<AgentConfig['permission']> {
  return async (request, context) => {
    const frame = journal.request(context.approvalId, permissionFrameRequest(request));
    host.emitFrame(sessionId, frame);
    host.emitStatus(sessionId, 'needs-input');
    return host.requests.parkPermission(sessionId, context.approvalId, request);
  };
}

/**
 * 提问应答通道。**分两种，判据是这次提交带没带预先批准。**
 *
 * ## 有人在场：把一次提问变成界面上一张等着人点的卡片
 *
 * 发帧 → 会话置为等输入 → 把请求挂在 `RequestHub` 上等应答。三件事缺一不可。
 * `skill_install`、桌面外观、MCP 的 elicitation 与子代理派发确认用的必须是**这同一个**
 * ——另造一份，弹窗会走一条界面不认识的通道。
 *
 * ## 无人值守：恒回 `unavailable`，一次都不挂起
 *
 * `submit.preapproval !== undefined` 是本仓既有的「无人值守」标记：全仓**只有定时任务
 * 那条路给它**（`automation/dispatch.ts` 的 `preapprovalOf`，注释原话"这一格就是无人
 * 值守与有人在场的分界"），控制面 `session.submit` 与队列那条路都传不进来。
 *
 * 少了这一档，一次定时任务触发的运行只要撞上任何一次提问就**永久卡死**：那条会话没有
 * 任何客户端在看，产不出 `unavailable`（`pending-request.ts` 只对 `$unknown` 请求回它）、
 * 没人 `answer`，而收掉挂起槽的 `dropSession` 与还并发预算的 `runBudget.release()`
 * 都在运行收尾的 `finally` 里——运行正卡在这一步。后果不止这一轮：那一格并发预算
 * 一直被占着，四条这样的任务之后整个桌面宿主不再接新运行
 * （`DEFAULT_MAX_CONCURRENT_RUNS`）。
 *
 * **`unavailable` 不是"用户拒绝"**（协议 `requests.ts` 明写）：它说的是"这个问题没有
 * 送达任何人"，而无人值守恰恰就是这句话的字面意思。落到子代理那一档就是照常派
 * （`tools.ts` 的 `dispatchRefusal` 第二条判定），与命令行非交互模式一字不差——
 * 那边 `drive.ts` 的 `onPrompt` 缺席时回的也正是它。
 *
 * **两条路共用同一个判据，是刻意的**：这一档不是"子代理专用"，任何一件要问用户的工具
 * 在无人值守下都是同一个死法，逐个包去打补丁只会漏掉下一个。
 */
function askResponderOf(
  host: ToposHost,
  submit: RunSubmit,
  journal: ReturnType<ToposHost['journalOf']>,
): InputResponder {
  if (submit.preapproval !== undefined) {
    return async () => ({ outcome: 'unavailable' });
  }
  return async (request) => {
    const id = randomUUID();
    const frame = journal.request(id, request);
    host.emitFrame(submit.sessionId, frame);
    host.emitStatus(submit.sessionId, 'needs-input');
    return host.requests.parkInput(submit.sessionId, id, request);
  };
}

function emitEvents(
  host: ToposHost,
  sessionId: string,
  journal: ReturnType<ToposHost['journalOf']>,
): (event: AgentEvent) => void {
  // 每次运行**自己一份**：跟踪器攒的是这一次的工具错误码，跨运行共用会让上一次的
  // 证据决定下一次的说法。
  const remedyFor = createRunRemedy();
  return (event) => {
    host.emitFrame(sessionId, journal.event(event));
    emitRemedy(host, sessionId, journal, remedyFor(event));
  };
}

/**
 * **这一次整轮都不受沙箱限制**，逐次说出来。
 *
 * `danger-full-access` 是唯一一档**根本不调沙箱接缝**的执行
 * （`topos-sandbox` D2）：模型跑的每一条命令都在真实文件系统上，工作区边界形同
 * 虚设。用户在输入框那里确认过一次，但确认是**会话级**的粘性状态——他挑完之后
 * 发的第十句话，屏幕上没有任何东西还在提醒他沙箱是关着的。
 *
 * 逐次留痕：能不能限制这件事会随平台、随一次误点悄悄变化，而不逐次留痕的话
 * 没有任何地方看得出来。
 */
export const RUN_UNCONFINED_CODE = 'RUN_UNCONFINED';

function emitRunUnconfined(
  host: ToposHost,
  sessionId: string,
  journal: ReturnType<ToposHost['journalOf']>,
): void {
  host.emitFrame(
    sessionId,
    journal.event({
      type: 'notice',
      level: 'warn',
      code: RUN_UNCONFINED_CODE,
      message: '这一轮在完全访问下运行：命令不经沙箱，工作区边界不生效。',
    }),
  );
}

/**
 * **这一轮没有人可问**，逐次说出来。
 *
 * 这条帧是这件事在屏幕上**唯一**的痕迹，不是锦上添花。在这一档之前，无人值守的运行
 * 会照旧发一张审批卡片、把会话置为等输入、五分钟后判超时——那张没人点的卡片本身
 * 就是"当时需要授权"的记录。应答通道撤掉之后它不再出现，而接替它的那条线索**在界面上
 * 读不到**：审批不放行时工具结局是 `rejected`，`transcript-model.ts` 只把 `error` 那一档
 * 标成失败；理由躺在 `tool.finished` 的 `error.message` 里，而桌面端一个字都不渲染。
 * 不补这一条，用户看到的是任务安静地少做了一件事，屏幕上没有任何一处说得出为什么。
 *
 * 形态照抄 {@link emitRunUnconfined}：逐次一条，而不是在任务配置里说一次就算数。
 */
export const RUN_UNATTENDED_CODE = 'RUN_UNATTENDED';

function emitRunUnattended(
  host: ToposHost,
  sessionId: string,
  journal: ReturnType<ToposHost['journalOf']>,
): void {
  host.emitFrame(
    sessionId,
    journal.event({
      type: 'notice',
      level: 'warn',
      code: RUN_UNATTENDED_CODE,
      message:
        '本次为定时任务的自动执行，没有可以向您发起授权请求的界面；' +
        '需要您当场授权的操作将不予执行，任务的其余步骤照常进行。' +
        '若该任务确实需要这类操作，请在「新建任务」中手动发起同一请求，并在界面提示时当场授权。',
    }),
  );
}

/** 「该怎么办」那条帧只有一份发出实现：两处各写一遍，措辞与等级必然漂移。 */
function emitRemedy(
  host: ToposHost,
  sessionId: string,
  journal: ReturnType<ToposHost['journalOf']>,
  message: string | undefined,
): void {
  if (message === undefined) {
    return;
  }
  host.emitFrame(
    sessionId,
    journal.event({ type: 'notice', level: 'warn', code: 'SANDBOX_REMEDY', message }),
  );
}

/**
 * 模型能碰 `.topos` 的哪一部分：边界表 + 开放给它写的那几个目录。
 *
 * 主题就住在 `themesRoot(home)`，这正是用户要的"模型写得进新主题"。名字由本包
 * 拥有（核心不认识 `desktop/` 这个命名空间），**判定由核心拥有**：
 * `assertRuntimeWriteAccess` 会拒绝任何把捆绑的 Node、插件产物、会话日志或明文
 * 密钥圈进来的根，所以这里不可能一不小心开得太宽——写错了是装配期当场炸。
 *
 * **不进沙箱的可写根**（`extraWritableRoots`）：那是 `Bash` 那条路，把主题目录
 * 一并交给受限进程，等于用一个只为写 JSON 开的口子换来一整片可被 `rm -rf` 的目录。
 */
export function runtimeAccessOf(
  host: ToposHost,
  workspaceRoot: string,
  submit: Omit<RunSubmit, 'budgetLease'>,
): Pick<
  AgentConfig,
  'boundary' | 'runtimeWritableRoots' | 'extraWritableRoots' | 'approvedMode' | 'preapproval'
> {
  return {
    /*
     * **模式从哪来：`approvedMode` 与 `preapproval` 互斥，一次只给一个。**
     *
     * 两个都给的话 `pickMode` 取前者，来源记成 `approval`——一个从未有人点头的运行，
     * 日志里会写着"用户批准的"，而 `SANDBOX_MODE_SOURCES` 存在的全部理由就是回答
     * 「这次为什么是可写的」。
     *
     * 更要命的是可写集合：收窄那条分支（`resolveSandboxPolicy` 里的
     * `narrowPolicyForUnattended`）键在 `preapproval !== undefined` 上。不给它，
     * 下面那句 `extraWritableRoots` 就把**整个 `$HOME`** 交给了一次无人值守的运行——
     * 而那正是 `exec/sandbox.ts` 亲手写下的那条攻击链（提示注入 → `rm -rf ~/Documents`）
     * 里最后一个还拦得住的环节。
     */
    ...(submit.preapproval === undefined
      ? { approvedMode: submit.sandboxMode as SandboxMode }
      : { preapproval: submit.preapproval }),
    boundary: createDesktopBoundary({
      agentHome: host.process.home,
      homedir: host.process.homedir,
      resolver: host.process.pathResolver,
      workspaceRoot,
    }),
    runtimeWritableRoots: [themesRoot(host.process.home)],
    /*
     * **整个用户主目录进可写集合。**
     *
     * 这是一次刻意的放宽，理由是原来那条边界让最普通的开发任务整个跑不起来：
     * `npm install` 要写 `~/.npm`、pip 要写 `~/.cache`、cargo 要写 `~/.cargo`，
     * 一个都写不了，而失败形态是 `EPERM` 加一句 `chown` 建议——模型于是去试 sudo，
     * 试不成就停在那里报"沙箱不允许"。用户实测记的原话是「沙箱的机制导致正常的
     * 任务都无法执行」。
     *
     * **没有静默放掉任何东西**：`.topos` 那几个落点（捆绑 Node、插件树、会话日志、
     * 引导文件、含明文密钥的系统配置）由 `createToolSuite` 无条件挖成禁区，
     * `Bash` 与 `Write` 两条路都拦；主目录**之外**（`/usr`、`/etc`、别人的家目录）
     * 仍在边界外，写它们要用户点头（`boundary.ts`）。
     *
     * 判断本身在 `@topos/core/deploy`，**不在这里就地写一个**：命令行那边要的是
     * 同一份答案，而 Windows 上这条放宽根本落不了地（那个后端的启动器只接受一个
     * 工作区，多给一个就把命令工具整个打死）——这种平台例外抄第二遍必然漂移。
     */
    extraWritableRoots: defaultWritableRootsFor({
      platform: process.platform,
      homedir: host.process.homedir,
    }),
  };
}

/**
 * 这一轮用哪个传输层。
 *
 * **宿主注入的那一份优先**：用例靠它换掉真端点。没有就按档案现造一份 OpenAI 形状的
 * ——那不是"某个端点"，是一种线上形状，绝大多数端点都提供兼容层。
 */
function transportFor(
  host: ToposHost,
  parts: Awaited<ReturnType<ToposHost['requireModel']>>,
): ReturnType<typeof createOpenAITransport> {
  return (
    host.transport ??
    createOpenAITransport({
      baseUrl: parts.profile.baseUrl,
      apiKey: parts.apiKey,
      auth: parts.profile.auth,
      fillUsage: parts.profile.fillUsage as readonly UsageField[],
    })
  );
}

/** 已完成装配后的异步模型循环；所有正常与失败收尾只从这里发生。 */
function startPreparedAgent(
  host: ToposHost,
  submit: RunSubmit,
  agent: ReturnType<typeof createAgent>,
  journal: ReturnType<ToposHost['journalOf']>,
  mcp: McpRuntime,
  run: ReturnType<typeof beginRun>,
  sessionCtx: ReturnType<typeof openSessionContext>,
): void {
  let failure: string | undefined;
  // 「被用户叫停」与「自己失败了」在这里就分开：状态信封只带得动一句原因，
  // 而桌面壳要用这个区别决定弹不弹通知（`run-outcome.ts` 的 `runWasStopped`）。
  let stopped = false;
  void agent
    .start({
      input: [
        {
          type: 'user.message',
          text: submit.text,
          at: submit.at,
          ...(submit.inputId === undefined ? {} : { inputId: submit.inputId }),
        },
      ],
    })
    .then((result) => {
      failure = runFailureReason(result);
      stopped = runWasStopped(result);
    })
    .catch((error: unknown) => {
      failure = error instanceof Error ? error.message : String(error);
      // 趁 journal 还在发：`finally` 里就把它扔了，那之后编不出帧。
      host.emitFrame(
        submit.sessionId,
        journal.event({
          type: 'error',
          error: { code: 'topos.host.run-failed', message: failure, retryable: true },
        }),
      );
    })
    .finally(async () => {
      try {
        await mcp.close();
      } catch {
        host.emitFrame(
          submit.sessionId,
          journal.event({
            type: 'notice',
            level: 'warn',
            code: 'MCP_CLOSE_FAILED',
            message: 'MCP 连接关闭失败；本轮其余资源已继续清理。',
          }),
        );
      } finally {
        host.runBudget.release(submit.budgetLease);
        host.requests.dropSession(submit.sessionId);
        host.mcpWorkspaceApprovals.end(submit.sessionId);
        host.dropJournal(submit.sessionId);
        run.dispose();
        sessionCtx.dispose();
        host.emitStatus(submit.sessionId, 'idle', failure, stopped);
        /*
         * **队里还压着话就交给泵**，不在这里自己 `dequeue` 了喂回 `submit`。
         *
         * 从前那条路会让用户的两句话调个个儿并就此停住（理由与实测形态写在
         * `drainAfterRun` 上）。档位与档案仍取排队那一句自己带的——泵走的是整份
         * `QueuedInput` 认领，将来给它加字段时也不会像位置参数那样静默漏掉。
         */
        drainAfterRun(host, submit.sessionId);
      }
    });
}

async function prepareRunMcp(input: {
  readonly host: ToposHost;
  readonly submit: RunSubmit;
  readonly workspace: Awaited<ReturnType<ToposHost['workspaceOf']>>;
  readonly journal: ReturnType<ToposHost['journalOf']>;
  readonly config: McpConfigDoc;
  readonly runtime: McpRuntime;
}) {
  emitMcpDiagnostics(input.host, input.submit.sessionId, input.journal, input.runtime);
  const workspaceAllowedServerIds = await input.host.mcpWorkspaceApprovals.begin(
    input.submit.sessionId,
    input.workspace.scope.dir,
    input.config,
    input.runtime,
  );
  await input.host.security.migrateLegacyMcpApprovals(
    input.workspace.workspaceId,
    legacyMcpApprovalRules(input.config.servers, workspaceAllowedServerIds),
  );
  const integration = mcpToolIntegration(input.runtime, (diagnostic) =>
    emitMcpDiagnostic(input.host, input.submit.sessionId, input.journal, diagnostic),
  );
  return { integration, workspaceAllowedServerIds };
}

function mcpBoundaryOf(
  runtime: McpRuntime,
  fallback: Parameters<typeof mcpBoundaryGuard>[2],
  prepared: Awaited<ReturnType<typeof prepareRunMcp>>,
) {
  return (tools: readonly Tool[]) =>
    mcpBoundaryGuard(runtime, tools, fallback, prepared.workspaceAllowedServerIds);
}

/**
 * 这一轮开场要摆出来的那几条告示：沙箱降级、无约束运行、无人值守。
 *
 * 三条摆在一处，是因为它们判的都是"这一轮和缺省有什么不一样"，而不是运行本身的编排。
 */
function emitRunNotices(
  host: ToposHost,
  submit: RunSubmit,
  journal: ReturnType<ToposHost['journalOf']>,
  notice: Parameters<typeof emitRemedy>[3],
): void {
  emitRemedy(host, submit.sessionId, journal, notice);
  if (submit.sandboxMode === UNRESTRICTED_SANDBOX_MODE) {
    emitRunUnconfined(host, submit.sessionId, journal);
  }
  if (submit.preapproval !== undefined) {
    emitRunUnattended(host, submit.sessionId, journal);
  }
}

/**
 * 装起这一轮并把它交给 agent。**预算那一格由调用方（{@link defaultDriver}）管**：
 * 这里从头到尾可能在任何一个 `await` 上抛（工作区没了、装配失败、沙箱起不来），
 * 而"抛了要把格子还回去"是一条只该写一遍的规矩。
 */
const startRun: RunDriver = async (host, submit) => {
  const parts = await host.requireModel(submit.modelProfileId);
  const thinking = thinkingForRun(parts.profile, submit.thinkingSnapshot);
  const session = host.sessions.require(submit.sessionId);
  const workspace = await host.workspaceOf(session.workspaceId);
  const enabledCapabilities = await enabledCapabilitiesOf(host);
  const mcpConfig = await readHostMcpConfig(host, enabledCapabilities);
  const runId = randomUUID();
  host.journalOf(submit.sessionId, runId);
  host.sessions.setPhase(submit.sessionId, 'running', { runId, lastSeq: 0 });
  host.emitStatus(submit.sessionId, 'running');
  const sessionCtx = openSessionContext(workspace, { sessionId: submit.sessionId });
  const run = beginRun(sessionCtx, { runId });
  let mcp: McpRuntime | undefined;
  try {
    /*
     * **把原因原样传下去**。`run.abort()` 不带原因的话，用户按停、会话归档、宿主收场
     * 在中止信号上完全同形，而界面对中止是静默的——后两种在屏幕上就成了"莫名结束"。
     */
    host.sessions.bindAbort(submit.sessionId, (reason) => run.abort(reason));
    const transport = transportFor(host, parts);
    const journal = host.journalOf(submit.sessionId, runId);
    /*
     * 提问通道**先拿出来**：`skill_install`、桌面外观、MCP 的 elicitation 与子代理派发
     * 确认全都要用它，而这几处用的**必须是同一个**——另造一份，弹窗会走一条界面不
     * 认识的通道。无人值守那一档为什么长得不一样，见 `askResponderOf`。
     */
    const ask = askResponderOf(host, submit, journal);
    const exec = execConfigOf(host, workspace.scope.root, submit.sandboxMode as SandboxMode);
    emitRunNotices(host, submit, journal, exec.notice);
    const { workRuntime, wiring } = await runWiringOf({
      host,
      run,
      workspace,
      exec,
      submit,
      journal,
      profile: parts.profile,
      /*
       * **外观那几件工具要的就是这一个 `ask`**（换主题、改排版每一次都得用户当场点头）。
       * 另造一份的话，弹窗会走一条界面不认识的通道——与技能安装同一条规矩，
       * 所以这里递的是上面那个，不是新建的。
       */
      ask,
    });
    const hostTools = await hostToolsOf({
      host,
      ask,
      signal: run.signal,
      workspaceId: workspace.workspaceId,
      sessionId: submit.sessionId,
      enabledCapabilities,
    });
    mcp = await openHostMcpRuntime(
      host,
      mcpConfig,
      host.env,
      workspace.scope.root,
      ask,
      run.signal,
      hostTools.map((tool) => tool.name),
    );
    const runMcp = mcp;
    const preparedMcp = await prepareRunMcp({
      host,
      submit,
      workspace,
      journal,
      config: mcpConfig,
      runtime: runMcp,
    });
    const runtimeAccess = runtimeAccessOf(host, workspace.scope.root, submit);
    const agentConfig: AgentConfig = {
      /*
       * **六个能力块插件的装配**：工具贡献 · 派生运行扩展 · 配置口袋 · 提示词标志与变量，
       * 四个键**一处产出**。
       *
       * 一处产出这件事是纪律不是审美：这份配置靠若干次 `...` 展开拼起来，同一个键写两处，
       * 后写的把前一处整个盖掉，而**没有任何一处会报错**。本文件为 `extraTools` 栽过一次
       * （两个互斥分支各写一个，一类工具悄悄消失）。
       *
       * 执行体注册表从这里进去（`WorkConfig.executors`）：派给成员或后台作业的项靠它才真的
       * 跑起来，也靠它在被级联收尾时真的被掐掉。
       */
      ...wiring,
      toolExtensions: [...(wiring.toolExtensions ?? []), preparedMcp.integration.toolExtension],
      toolFinalizers: [...(wiring.toolFinalizers ?? []), preparedMcp.integration.toolFinalizer],
      /*
       * **技能安装工具**。缺了它的后果实测过：用户说「装这个技能」，模型手里没有
       * 工具，只能改用 `Bash` 手工克隆——而沙箱的环境表是空的（`$HOME` 为空、
       * `PATH` 里没有 git / npx），`<ws>/skills/` 又在可写边界之外。它一路撞
       * `npx: command not found`、`/.nvm/...`、npm 缓存无权限，十四次调用之后把技能
       * 装进了 `~/.claude/skills`，**而不是工作区**——于是 `Skill` 永远加载不到它。
       * 整个过程没有任何一处报错，用户只看到 agent 忙活半天然后事情没成。
       *
       * 与命令行同一份实现、同一个开关名（`@topos/plugin-skill`）：同一台机器上
       * 两个宿主对同一句话的理解必须一致。
       */
      /*
       * 宿主自带的那几件工具合成一份：今天是技能安装与连接器发送，各由一个开关控制
       * （产出在 `run-host-tools.ts`，桌面外观早已搬去 `@topos/plugin-app-theme`）。
       *
       * **必须合并**：两处各写一个 `extraTools` 的话，后写的会把前一个整个盖掉——
       * 而那种覆盖没有任何地方会报错，只是某一类工具在模型的表里悄悄消失。
       *
       * **图像那两块不从这里进**：它们是那两个插件包的工具贡献，走 `wiring` 那条
       * （`toolExtensions`），因此拿得到这次装配真正在用的那份运行上下文。
       */
      ...(hostTools.length === 0 ? {} : { extraTools: hostTools }),
      /*
       * **RPM 闸**：档案里填了额度才装（见 `rateLimitConfigOf`）。
       *
       * 挂在这一层而不是传输层：并发的子代理与团队成员各有自己的 `ModelClient`，
       * 但它们的 `AgentConfig` 是从这一份展开下去的——同一个实例顺着那条链共用一份额度，
       * 各造一份就是 N × 额度，症状与压根没限流一模一样。
       */
      ...rateLimitConfigOf(parts.profile, parts.apiKey),
      ...RUN_BUDGETS,
      modelName: parts.profile.remoteModelId,
      // 落进会话日志：重放时"当时用的是哪个档案"要答得出来。
      modelProfileId: parts.profile.id,
      ...chatModelDefaultsOf(parts.profile),
      ...thinking,
      transport,
      deploymentMode: submit.sandboxMode as SandboxMode,
      shell: exec.shell,
      shellDialect: exec.shellDialect,
      bashTool: exec.bashTool,
      env: exec.env,
      /*
       * **长驻进程按会话取，不按运行造**（与上面 `members` 同一条理由，也是同一个 bug 的
       * 两种形态）。这一行就是「起个开发服务器」能活过本轮的全部落地：这里写成
       * `createBackgroundProcesses()` 的话，每轮一份新的空表，模型下一轮既读不到输出
       * 也杀不掉它，而进程还在机器上跑着。
       */
      background: host.background.of(submit.sessionId),
      requiredEnforcement: HOST_REQUIRED_ENFORCEMENT,
      // 批准的模式与预先批准都从这里来，**且只从这里来**（见 `runtimeAccessOf`）。
      ...runtimeAccess,
      approvalPolicy: runApprovalPolicy(host, workspace, sessionCtx, submit),
      boundaryForTools: mcpBoundaryOf(runMcp, runtimeAccess.boundary, preparedMcp),
      // **无人值守时这一格是空的**，且必须真的空着：见 `permissionSlotOf`。
      ...permissionSlotOf(host, submit, journal),
      ask,
      events: emitEvents(host, submit.sessionId, journal),
    };
    // 回填：成员执行体要这份配置，收尾器要**包过发布层的**那份工作项存储。
    const agent = workRuntime.ready(createAgent(run, agentConfig), agentConfig);
    startPreparedAgent(host, submit, agent, journal, runMcp, run, sessionCtx);
  } catch (error) {
    try {
      await mcp?.close();
    } catch {
      // 关闭失败不得替换真正的装配错误；下面仍会释放本轮所有本地资源。
    } finally {
      host.requests.dropSession(submit.sessionId);
      host.mcpWorkspaceApprovals.end(submit.sessionId);
      host.dropJournal(submit.sessionId);
      run.dispose();
      sessionCtx.dispose();
    }
    throw error;
  }
};

/**
 * 真模型循环。覆盖率不计：需要活的传输，测试用注入的 driver。
 *
 * **这一层只做一件事：让预算那一格与"这一轮到底起来没有"对上。**
 *
 * `acquire()` 在装配之前，而还格子的那一处（`agent.start()` 的 `finally`）在装配
 * **之后**——中间隔着工作区打开、能力块装配、沙箱探测好几个 `await`。任何一处抛出，
 * 那一格就被永久吃掉：攒够并发上限之后每一条提交都排队，而再也没有运行会结束来释放。
 * 那是一次只能靠重启客户端解开的死锁，且屏幕上没有任何一处说得出为什么。
 */
export const defaultDriver: RunDriver = async (host, submit) => {
  host.runBudget.acquire(submit.budgetLease);
  try {
    if (await deferMcpSetup(host, submit)) {
      host.runBudget.release(submit.budgetLease);
      return;
    }
    await startRun(host, submit);
  } catch (error: unknown) {
    // **先还格子**：还回去会顺带放行一条排队的会话（`run-queue.ts`），而那正是
    // 这一格被吃掉时永远等不到的东西。
    host.runBudget.release(submit.budgetLease);
    reportUnstarted(host, submit.sessionId, error);
    /*
     * **队里压着的那句由 `dispatchInput` 善后，不在这里做。**
     *
     * 那一层是 `await this.driver(...)` 的调用点，因此对**每一个** driver 都成立；
     * 写在这里的话，换一个 driver（用例里的替身、将来别的实现）就得把同一条规矩
     * 重做一遍——而漏掉的现象是"发出去的第二句石沉大海"，没有任何一处会报错。
     */
    throw error;
  }
};

/**
 * 这一轮没能起来：把相位落回去，并**把原因带上**。
 *
 * 不落相位的话，会话停在 `running` 上，而没有任何东西会再碰它——界面上那条任务
 * 永远转着圈。原因原样带上，是因为这一层不认识失败的成因（模型档案没了、工作区被
 * 移走了、沙箱起不来都会走到这里），自己概括一句只会把唯一说得清的那句话丢掉。
 *
 * **它自己不许再抛**：调用方紧接着要把原来那条错抛出去，这里再抛一次就把真正的
 * 病因换成了一条"会话不存在"。会话确实可能刚好在这一刻被归档掉。
 */
function reportUnstarted(host: ToposHost, sessionId: string, error: unknown): void {
  try {
    host.emitStatus(sessionId, 'idle', error instanceof Error ? error.message : String(error));
  } catch {
    // 会话已经不在表里了（归档、收场）：相位无处可落，而那不是这条失败的病因。
  }
}
