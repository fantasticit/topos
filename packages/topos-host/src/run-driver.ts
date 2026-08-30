import { randomUUID } from 'node:crypto';

import {
  applyKernelPluginRuntimeContexts,
  beginRun,
  createAgent,
  createOpenAITransport,
  UNRESTRICTED_SANDBOX_MODE,
  isSandboxError,
  type AgentConfig,
  type AgentEvent,
  type InputResponder,
  type RunContext,
  type SandboxMode,
  type UsageField,
} from '@topos/core';
import { hostPluginRuntimeServices } from './plugin-runtime-services.js';
import { registerPluginPermission } from './plugin-permissions.js';
import { openHostPluginScope, releaseHostPluginScopes } from './plugin-scopes.js';
import { hostSessionContext } from './plugin-sessions.js';
import {
  buildAgentProcessEnv,
  defaultWritableRootsFor,
  resolveAgentShell,
  type ShellDialect,
} from '@topos/core/deploy';

import { createDesktopBoundary } from './boundary.js';
import { commandCapabilityOf } from './command-capability.js';
import { rateLimiterFor } from './rate-limit-registry.js';
import { createRunRemedy } from './run-remedy.js';
import { drainAfterRun } from './run-queue.js';

import { DEFAULT_TURN_BUDGET, runWiringOf } from './run-wiring.js';
import { readDisabledCapabilities } from './capability-state.js';
import { capabilityEnabledSet } from './host-capabilities.js';
import {
  kernelPluginCapabilitiesOf,
  kernelPluginRuntimeContextsOf,
  kernelPluginPromptDefaultsOf,
} from './kernel-plugins.js';

import { type RunDriver, type RunSubmit, type ToposHost } from './host.js';
import { HOST_REQUIRED_ENFORCEMENT, type ModelProfile } from './types.js';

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
  profile: ModelProfile,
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
    const frame = journal.request(context.approvalId, {
      type: 'permission',
      violation: request.violation,
      ...(request.callId === undefined ? {} : { callId: request.callId }),
      ...(request.toolName === undefined ? {} : { toolName: request.toolName }),
    });
    host.emitFrame(sessionId, frame);
    host.emitStatus(sessionId, 'needs-input');
    return host.requests.parkPermission(sessionId, context.approvalId, request);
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
 * 插件自行声明运行时可写根，统一安装器合并，核心拒绝覆盖必需的运行时文件。
 */
export function runtimeAccessOf(
  host: ToposHost,
  workspaceRoot: string,
  submit: RunSubmit,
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
      fillUsage: parts.profile.fillUsage as readonly UsageField[],
    })
  );
}

/** 已完成装配后的异步模型循环；所有正常与失败收尾只从这里发生。 */
async function disposeRunResources(host: ToposHost, run: RunContext): Promise<void> {
  const errors: unknown[] = [];
  try {
    await releaseHostPluginScopes(host, [run]);
  } catch (error) {
    errors.push(error);
  }
  if (errors.length > 0) {
    throw new AggregateError(errors, '运行资源释放失败。');
  }
}

function startPreparedAgent(
  host: ToposHost,
  submit: RunSubmit,
  agent: ReturnType<typeof createAgent>,
  journal: ReturnType<ToposHost['journalOf']>,
  run: ReturnType<typeof beginRun>,
): void {
  let failure: string | undefined;
  void agent
    .start({ input: [{ type: 'user.message', text: submit.text, at: submit.at }] })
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
        await disposeRunResources(host, run);
      } catch {
        host.emitFrame(
          submit.sessionId,
          journal.event({
            type: 'notice',
            level: 'warn',
            code: 'RUNTIME_CLEANUP_FAILED',
            message: '部分运行资源关闭失败；本轮其余资源已继续清理。',
          }),
        );
      } finally {
        host.runBudget.release();
        host.requests.dropSession(submit.sessionId);
        host.dropJournal(submit.sessionId);
        run.dispose();
        host.emitStatus(submit.sessionId, 'idle', failure);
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

async function applyHostPluginRuntime(
  host: ToposHost,
  run: RunContext,
  config: AgentConfig,
): Promise<AgentConfig> {
  const scope = await openHostPluginScope(host, run);
  const disabled = await readDisabledCapabilities(host.process.docs);
  const enabled = capabilityEnabledSet({
    env: host.env,
    disabled,
    plugins: kernelPluginCapabilitiesOf(host),
  });
  const runtimeContexts = await kernelPluginRuntimeContextsOf(host, enabled);
  const seeded = {
    ...config,
    promptContext: {
      ...config.promptContext,
      flags: { ...kernelPluginPromptDefaultsOf(host), ...config.promptContext?.flags },
    },
  };
  return applyKernelPluginRuntimeContexts(runtimeContexts, run, seeded, {
    ...(await hostPluginRuntimeServices(host, enabled, run)),
    scope,
    onDispose: scope.onDispose,
    onPermissionApproval: (handler) =>
      scope.onDispose(registerPluginPermission(host, run.session.sessionId, handler)),
  });
}

/**
 * 装起这一轮并把它交给 agent。**预算那一格由调用方（{@link defaultDriver}）管**：
 * 这里从头到尾可能在任何一个 `await` 上抛（工作区没了、装配失败、沙箱起不来），
 * 而"抛了要把格子还回去"是一条只该写一遍的规矩。
 */
const startRun: RunDriver = async (host, submit) => {
  const parts = await host.requireModel(submit.modelProfileId);
  const session = host.sessions.require(submit.sessionId);
  const workspace = await host.workspaceOf(session.workspaceId);
  const runId = randomUUID();
  host.journalOf(submit.sessionId, runId);
  host.sessions.setPhase(submit.sessionId, 'running', { runId, lastSeq: 0 });
  host.emitStatus(submit.sessionId, 'running');
  const sessionCtx = hostSessionContext(host, workspace, submit.sessionId);
  const run = beginRun(sessionCtx, { runId });
  try {
    /*
     * **把原因原样传下去**。`run.abort()` 不带原因的话，用户按停、会话归档、宿主收场
     * 在中止信号上完全同形，而界面对中止是静默的——后两种在屏幕上就成了"莫名结束"。
     */
    host.sessions.bindAbort(submit.sessionId, (reason) => {
      run.abort(reason);
    });
    const transport = transportFor(host, parts);
    const journal = host.journalOf(submit.sessionId, runId);
    /*
     * 提问通道**先拿出来**：`skill_install` 也要用它。
     *
     * 那个工具每一次都得用户当场点头（装一份技能等于让模型改自己此后的行为指引），
     * 因此没有应答通道就不该注册它——装上等于给模型一条「问了必然没人答」的路。
     * 这里两处用的必须是同一个：另造一份，弹窗会走一条界面不认识的通道。
     */
    const ask: InputResponder = async (request) => {
      const id = randomUUID();
      const frame = journal.request(id, request);
      host.emitFrame(submit.sessionId, frame);
      host.emitStatus(submit.sessionId, 'needs-input');
      return host.requests.parkInput(submit.sessionId, id, request);
    };
    const exec = execConfigOf(host, workspace.scope.root, submit.sandboxMode as SandboxMode);
    emitRemedy(host, submit.sessionId, journal, exec.notice);
    if (submit.sandboxMode === UNRESTRICTED_SANDBOX_MODE) {
      emitRunUnconfined(host, submit.sessionId, journal);
    }
    const wiring = await runWiringOf(host);
    const runtimeAccess = runtimeAccessOf(host, workspace.scope.root, submit);
    const baseAgentConfig: AgentConfig = {
      ...wiring,
      /*
       * **RPM 闸**：档案里填了额度才装（见 `rateLimitConfigOf`）。
       *
       * 挂在这一层而不是传输层：并发的子代理与团队成员各有自己的 `ModelClient`，
       * 但它们的 `AgentConfig` 是从这一份展开下去的——同一个实例顺着那条链共用一份额度，
       * 各造一份就是 N × 额度，症状与压根没限流一模一样。
       */
      ...rateLimitConfigOf(parts.profile, parts.apiKey),
      maxTurns: DEFAULT_TURN_BUDGET,
      modelName: parts.profile.model,
      // 落进会话日志：重放时"当时用的是哪个档案"要答得出来。
      modelProfileId: parts.profile.id,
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
      permission: permissionResponder(host, submit.sessionId, journal),
      ask,
      events: emitEvents(host, submit.sessionId, journal),
    };
    const agentConfig = await applyHostPluginRuntime(host, run, baseAgentConfig);
    const agent = createAgent(run, agentConfig);
    startPreparedAgent(host, submit, agent, journal, run);
  } catch (error) {
    try {
      await disposeRunResources(host, run);
    } catch {
      // 关闭失败不得替换真正的装配错误；下面仍会释放本轮所有本地资源。
    } finally {
      host.requests.dropSession(submit.sessionId);
      host.dropJournal(submit.sessionId);
      run.dispose();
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
  host.runBudget.acquire();
  try {
    await startRun(host, submit);
  } catch (error: unknown) {
    // **先还格子**：还回去会顺带放行一条排队的会话（`run-queue.ts`），而那正是
    // 这一格被吃掉时永远等不到的东西。
    host.runBudget.release();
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
