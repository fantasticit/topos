import { persistPluginPermission } from './plugin-permissions.js';
import type { ApprovalDecision, InputOutcome } from '@topos/core';

import { failWorkspace, HostError, isHostError } from './errors.js';
import type { ToposHost } from './host.js';
import {
  asRecord,
  optionalString,
  parseJsonRpc,
  requiredBoolean,
  requiredString,
  requiredText,
  rpcFailure,
  rpcSuccess,
} from './json-rpc.js';
import { revealWorkspace } from './reveal.js';
import {
  beginQueuedEdit,
  cancelQueuedEdit,
  promoteQueued,
  removeQueued,
  reorderQueue,
  updateQueued,
} from './run-queue.js';
import { handleCapability } from './capability-rpc.js';
import { DIAGNOSTICS_METHODS, handleDiagnostics } from './diagnostics-rpc.js';
import { doctorCheck } from './doctor-check.js';
import { profileFromParams } from './model-doc.js';
import { runInspect, sessionReplay, statsOverview } from './observability-rpc.js';
import {
  approveKernelPlugin,
  listKernelPlugins,
  removeKernelPlugin,
  revokeKernelPlugin,
} from './kernel-trust.js';
import { listPluginCommands } from './plugin-command-rpc.js';
import { saveUploadFor } from './uploads.js';
import { writeDesktopConfig } from './desktop-config.js';
import { rememberComposerShortcut } from './composer-shortcut-rpc.js';
import type { JsonRpcRequest, JsonRpcResponse, SandboxOption } from './types.js';
import { SANDBOX_OPTIONS } from './types.js';
import { diagnosticRuntimeOf } from './diagnostics/plugins.js';

export async function dispatchControl(host: ToposHost, raw: unknown): Promise<JsonRpcResponse> {
  let request: JsonRpcRequest;
  try {
    request = parseJsonRpc(raw);
  } catch (error) {
    return failure(null, error);
  }
  try {
    const result = await handle(host, request.method, request.params);
    return rpcSuccess(request.id, result);
  } catch (error) {
    return failure(request.id, error);
  }
}

type MethodHandler = (
  host: ToposHost,
  params: Record<string, unknown>,
) => Promise<unknown> | unknown;

const METHODS: Record<string, MethodHandler> = {
  'plugin.catalog': async (host, params) =>
    (await diagnosticRuntimeOf(host)).catalog(
      requiredString(params, 'group'),
      params.params === undefined ? {} : asRecord(params.params, '目录查询参数'),
    ),
  'workspace.list': (host) => host.listWorkspaces(),
  /*
   * 在文件管理器里打开一个工作区的文件夹。
   *
   * **路径由宿主自己算**（`workspace.scope.root`），客户端只说得出"哪个工作区"——
   * 与 `library.reveal` 同一条裁决：界面传路径等于把「揭示任意路径」这个能力交给
   * 渲染层，而它只该说得出一个标识。
   */
  'workspace.reveal': async (host, params) =>
    revealWorkspace(
      await host.workspaceOf(
        optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId ?? failWorkspace(),
      ),
    ),
  'workspace.create': createWorkspaceFrom,
  'workspace.select': selectWorkspaceFrom,
  /*
   * 用户上传。**名字与落点都由宿主定**（见 `ToposHost.saveUpload`）：客户端只说得出
   * "这份东西叫什么、内容是什么"，说不出它该落在盘上的哪里，那也不该由它说。
   */
  'workspace.upload': (host, params) =>
    saveUploadFor(
      host,
      optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId ?? failWorkspace(),
      requiredString(params, 'name'),
      requiredString(params, 'bytes'),
    ),
  // 桌面端自己的那点状态。与命令行的配置对称，**谁也不读谁的**。
  'desktop.settings': (host) => host.desktopSettings(),
  'desktop.remember-workspace': (host, params) =>
    host.rememberWorkspace(requiredString(params, 'workspaceId')),
  /*
   * 引导页问的那一句。**空串是"清掉"**——那一节提示词会跟着删。
   *
   * 用 `requiredText` 而不是 `requiredString`：后者拒空串，于是「先跳过」与设置里的
   * 「把名字删掉」两条路在真宿主上百分之百失败。这行注释此前就写着"空串是清掉"，
   * 而代码没兑现它。
   */
  'desktop.remember-name': (host, params) => host.rememberName(requiredText(params, 'displayName')),
  /*
   * **自动压缩这一档**：知道上下文窗口就压（`run-wiring.ts` 的 `contextConfigOf`），
   * 这里是用户把它关掉的那条路。
   *
   * 它从前是环境变量 `TOPOS_CONTEXT_AUTO_COMPACT`、且不拨即关——桌面客户端的用户
   * 不会去设环境变量，那等于这个功能永远不发生。搬进桌面配置之后读那一侧不必再加
   * 方法：`desktop.settings` 回的就是整份 `DesktopConfig`，这一格跟着一起出去。
   *
   * 与 `capability.set-model` 同一条路子直接写盘，不经 `ToposHost` 的方法：那份文件
   * 已经顶到有效行上限，而这一下没有任何只有宿主实例才知道的东西。
   */
  'desktop.remember-auto-compact': (host, params) => rememberAutoCompact(host, params),
  'desktop.remember-composer-shortcut': (host, params) => rememberComposerShortcut(host, params),
  'desktop.remember-memory-proposals': (host, params) => rememberMemoryProposals(host, params),
  // **内存里活着的 + 盘上留下的**：只报前者，客户端一重启就看不到昨天的对话了。
  'session.list': (host, params) => host.listSessions(optionalString(params, 'workspaceId')),
  'session.create': (host, params) =>
    host.createSession(optionalString(params, 'sessionId'), optionalString(params, 'workspaceId')),
  'session.archive': archiveSessionFrom,
  // 强制接管：抢一把被别端握着的会话锁。**用户显式点头才走这条**，见 `takeoverSession`。
  'session.takeover': (host, params) => host.takeoverSession(requiredString(params, 'sessionId')),
  'session.submit': submitFrom,
  'session.interrupt': interruptFrom,
  'session.answer': answerFrom,
  /*
   * **队列控制面。** 一律按 `id` 定位而不是下标：出队随时可能发生（泵认领、放行失败
   * 回填队首），用户按下按钮时看到的那个位置，请求送达时可能已经指向别人了。
   *
   * 三条变更**回执要说得出失败是哪一种**（`QueueChange`）：「刚被放行」与「根本没有
   * 这个 id」在队列里都表现为找不到，但对用户是完全不同的两句话。改序没有这一档——
   * 它认不出的身份一律忽略，真实的项一个都不会丢。
   */
  'session.queue.reorder': (host, params) => {
    reorderQueue(
      host,
      requiredString(params, 'sessionId'),
      optionalStringArray(params, 'ids') ?? [],
    );
    return { ok: true };
  },
  'session.queue.remove': (host, params) =>
    removeQueued(host, requiredString(params, 'sessionId'), requiredString(params, 'id')),
  'session.queue.update': (host, params) =>
    updateQueued(
      host,
      requiredString(params, 'sessionId'),
      requiredString(params, 'id'),
      requiredString(params, 'text'),
    ),
  'session.queue.edit.start': (host, params) =>
    beginQueuedEdit(host, requiredString(params, 'sessionId'), requiredString(params, 'id')),
  'session.queue.edit.cancel': (host, params) =>
    cancelQueuedEdit(host, requiredString(params, 'sessionId'), requiredString(params, 'id')),
  'session.queue.promote': (host, params) =>
    promoteQueued(host, requiredString(params, 'sessionId'), requiredString(params, 'id')),
  'model.list': (host) => host.listModels(),
  'model.upsert': (host, params) =>
    host.upsertModel(profileFromParams(params), optionalString(params, 'apiKey')),
  'model.select': (host, params) => host.selectModel(requiredString(params, 'profileId')),
  /*
   * **这里从前有四条 `model.vision` / `model.set-vision` / `model.image-gen` /
   * `model.set-image-gen`。它们没了，换成了 `capability.set-model`。**
   *
   * 那四条把「哪一块能力用哪个模型」做成了**主模型配置的两个具名字段**，于是 core 的
   * 模型档案结构里写着某个插件的名字，而第三方插件想要一个自己的模型时唯一的路是
   * 回来改 core。现在那条指派住在通用绑定表里，键由声明它的那个包拥有。
  /*
   * **不留一个半吊子的关停。**
   *
   * 从前它只 `dispose()`：不还锁、不关监听、不退出。真被调了的结果是运行时被拆、
   * 服务还在听、之后每一条 RPC 都撞在 disposed 的上下文上，而锁全留在盘上冒充
   * "上次崩了"。整条链的收场只有一个正确实现（`main.ts` 的 `shutdownHost`），
   * 而那一份要拿到 listening 句柄——控制面这一层拿不到。
   *
   * 所以这里只做**它做得对的那部分**：还锁。收掉进程由壳负责（stdin 上的
   * `shutdown` 行 / 信号），那条路才走得完整。
   */
  'host.shutdown': async (host) => {
    await host.releaseSessionLocks();
    return { ok: true };
  },
  /*
   * **内核级插件的授信门禁**（D7 在桌面上的那一屏）。
   *
   * 这里曾经还有四条 `plugin.list` / `plugin.audit` / `plugin.enable` / `plugin.disable`
   * ——沙箱插件（独立进程、按能力声明关着跑，「启用」是开一个开关）那一路。整条机制
   * 已经退役：「只有一种插件」的裁决之后，那四条描述的是一个不存在的差别。
   *
   * 列与批分成两条方法，因为它们的副作用差着量级：列**一行插件代码都不执行**
   * （发现与 import 是两件事，这正是门禁存在的前提），批则会把一份三方代码
   * 拉进本进程。合成一条"带 approve 参数的方法"等于让那个区别取决于一个布尔。
   *
   * 它**不是** agent 的 `ask`：那条通道要等一次运行的应答通道建起来才存在，而加载
   * 必须在造 agent 之前；更根本的是这道闸防的正是模型自己（`kernel-trust.ts` 文件头）。
   */
  'plugin.kernel.list': (host) => listKernelPlugins(host),
  'plugin.kernel.approve': (host, params) =>
    approveKernelPlugin(host, requiredString(params, 'id'), requiredString(params, 'digest')),
  /*
   * **停用**：与 `approve` 对称的那一半，此前整条链上一处都没有。
   *
   * **不收 `digest`**，与批准刻意不同：批准针对的是用户看着卡片点头的那一份内容，
   * 而停用针对的是这个包——他要收回的是「这个东西能在我的运行时里跑」这件事。
   * 要求摘要一致的话，一个刚被改过内容的包反而撤不掉，而那正是最该撤的情形。
   */
  'plugin.kernel.revoke': (host, params) => revokeKernelPlugin(host, requiredString(params, 'id')),
  'plugin.kernel.remove': (host, params) => removeKernelPlugin(host, requiredString(params, 'id')),
  /*
   * **插件贡献的斜杠命令**：生效的那张表，加上每一条没生效的理由。
   *
   * 与上面两条又是不同的副作用等级：`list` 一行插件代码都不执行，`approve` 把一份
   * 三方代码拉进本进程，而这一条**要装**（命令是插件在 `activate` 里注册的），
   * 走的却是同一轮装配（`state.full`）——因此它既不多问一次授信，也不多 `import`
   * 一遍。全文与三个裁决（内置名单为空、技能名单取进程级两层、被拒的一并吐出）
   * 写在 `plugin-command-rpc.ts` 的文件头上。
   *
   * **批准之后要再问一次**：第二轮装上的包带来的命令只能这么拿到（拉取式，不推送）。
   */
  'plugin.kernel.commands': (host, params) =>
    listPluginCommands(host, optionalString(params, 'workspaceId')),
  /*
   * 能力块那一半。**与 `plugin.kernel.*` 分开**：极性相反（缺省全开 vs 缺省不加载）、
   * 装载方式不同（编译期链接 vs 运行时发现），而最要紧的是**那两下不是同一种动作**
   * ——拨一个能力块是可来回拨的偏好（下次运行生效），批一个内核插件是一次不可逆的
   * 授信（当场 `import`，而 ESM 没有卸载）。理由写在 `capability-rpc.ts` 的文件头。
   */
  /*
   * 能力块三条：列出来、拨一下、**给它指派一个模型**。
   *
   * 第三条是「插件要用的模型，配置跟着插件走」的落点：它不认识「图像」这两个字，
   * 只认识「哪一块、哪一格槽、指到哪个档案」——因此再来一块要模型的能力时，
   * 这里一行都不用改。
   */
  ...bindMethods(['capability.list', 'capability.set', 'capability.set-model'], handleCapability),
  // 诊断信息导出三条：挑、导、揭示。此前叫 `automation.export`，改名的理由与形状
  // 都写在 `diagnostics-rpc.ts` 的文件头（包里如今装着手工开的对话正文）。
  ...bindMethods(DIAGNOSTICS_METHODS, handleDiagnostics),
  // 设置里的长期记忆管理：用户级与工作区级共用这一组读写入口。
  // MCP 配置与 CLI 共读用户级 config.json；列表和回执始终经过秘密脱敏。
  /*
   * 可观测性四件套（`topos-observability` §8）。
   *
   * 都**跨会话 / 跨工作区读盘**，与"当前选中哪个工作区"无关（`run.inspect` 与
   * `session.replay` 除外，它们得知道去哪个工作区找那条会话），所以不走
   * `workspaceOf` 那条前置。
   */
  'stats.overview': (host, params) => statsOverview(host, foldOptionsOf(params)),
  'doctor.check': (host) => doctorCheck(host),
  'run.inspect': (host, params) =>
    runInspect(host, {
      sessionId: requiredString(params, 'sessionId'),
      runId: requiredString(params, 'runId'),
      workspaceId: optionalString(params, 'workspaceId'),
    }),
  // 一条会话摊成它的每一次运行。与 `run.inspect` 的区别是**主分组**：那个按 `runId`
  // 取一次，这个把整条对话铺开——用户挑的是"哪次对话"，而不是一个他从没见过的运行标识。
  'session.replay': (host, params) =>
    sessionReplay(host, {
      sessionId: requiredString(params, 'sessionId'),
      workspaceId: optionalString(params, 'workspaceId'),
    }),
  /*
   * 装一份技能。**两条来路，一个落点**（`<AGENT_HOME>/skills`，见 `skill-install-rpc.ts`）。
   *
   * `force` 缺省是 `false`：**同名不静默覆盖**。技能是用户自己攒的东西，一次手滑的
   * 重装把他改过的正文抹掉，盘上不留任何痕迹。要覆盖得客户端显式说出来——而客户端
   * 那一侧要先问过人（界面上是一个必须勾的确认）。
   */
};

function bindMethods(
  names: readonly string[],
  run: (host: ToposHost, method: string, params: Record<string, unknown>) => Promise<unknown>,
): Record<string, MethodHandler> {
  return Object.fromEntries(
    names.map((method) => [method, (host, params) => run(host, method, params)]),
  );
}

async function handle(host: ToposHost, method: string, rawParams: unknown): Promise<unknown> {
  const params = rawParams === undefined ? {} : asRecord(rawParams, 'params');
  const run = METHODS[method];
  if (run === undefined) {
    return (await diagnosticRuntimeOf(host)).dispatchControl(method, params);
  }
  return run(host, params);
}

/**
 * 新建一个工作空间。
 *
 * **`root` 这一格必须往下送**：它是用户在系统选择器里挑的那个文件夹。此前这里只读
 * `workspaceId` 与 `name`，`root` 一路是 `undefined`，于是落点退回 `~/topos/<id>`
 * ——实测形态是用户在 Windows 上挑了 D 盘一个目录，产物仍旧写进
 * `C:\\Users\\<他>\\topos\\<id>`。
 *
 * 库那一层（`ToposHost.createWorkspace` 的第三个入参、`composition/workspace.ts`
 * 的落点登记表）一直是齐的，**断的只有这一格**。
 *
 * `name` 与 `root` 各自可缺：`exactOptionalPropertyTypes` 下可选参数不收显式
 * `undefined`，所以按实际给了哪几个分别调用，而不是传一串 undefined 下去。
 */
function createWorkspaceFrom(
  host: ToposHost,
  params: Record<string, unknown>,
): Promise<{ id: string; name: string }> {
  const workspaceId = requiredString(params, 'workspaceId');
  const name = optionalString(params, 'name');
  const root = optionalString(params, 'root');
  if (root !== undefined) {
    return host.createWorkspace(workspaceId, name ?? workspaceId, root);
  }
  return name === undefined
    ? host.createWorkspace(workspaceId)
    : host.createWorkspace(workspaceId, name);
}

function selectWorkspaceFrom(
  host: ToposHost,
  params: Record<string, unknown>,
): { workspaceId: string } {
  const seqBefore = snapshotSeq(host);
  const result = host.selectWorkspace(requiredString(params, 'workspaceId'));
  assertSeqUntouched(host, seqBefore);
  return result;
}

async function archiveSessionFrom(
  host: ToposHost,
  params: Record<string, unknown>,
): Promise<{ archived: true }> {
  await host.archiveSession(requiredString(params, 'sessionId'));
  return { archived: true };
}

function submitFrom(host: ToposHost, params: Record<string, unknown>): Promise<unknown> {
  return host.submit(
    requiredString(params, 'sessionId'),
    requiredString(params, 'text'),
    sandboxOf(params),
    // 会话级的模型选择：界面上那个下拉挑的是这一段对话用它，不改全局默认。
    optionalString(params, 'modelProfileId'),
  );
}

/**
 * 拨一下自动压缩，**回执给这一档的新值**——界面据它把开关画对，不必再查一次。
 *
 * 写的是合并写入（`writeDesktopConfig` 自己就是合并的）：只拨这一格不该把称呼、
 * 主题或上次开的工作区抹掉。
 */
function rememberAutoCompact(
  host: ToposHost,
  params: Record<string, unknown>,
): { readonly autoCompact: boolean } {
  const enabled = requiredBoolean(params, 'enabled');
  writeDesktopConfig(host.process.home, { autoCompact: enabled });
  return { autoCompact: enabled };
}

function rememberMemoryProposals(
  host: ToposHost,
  params: Record<string, unknown>,
): { readonly memoryProposals: boolean } {
  const enabled = requiredBoolean(params, 'enabled');
  writeDesktopConfig(host.process.home, { memoryProposals: enabled });
  return { memoryProposals: enabled };
}

function interruptFrom(host: ToposHost, params: Record<string, unknown>): { ok: true } {
  return host.interruptSession(requiredString(params, 'sessionId'));
}

function requestIdOf(params: Record<string, unknown>): string {
  return optionalString(params, 'requestId') ?? requiredString(params, 'approvalId');
}

async function answerFrom(
  host: ToposHost,
  params: Record<string, unknown>,
): Promise<{ ok: boolean }> {
  const sessionId = requiredString(params, 'sessionId');
  const id = requestIdOf(params);
  const pending = host.requests.get(id);
  if (pending === undefined || pending.sessionId !== sessionId) {
    // 槽不在也要先校验决策词：`unavailable` 必须走 error，不能变成 ok: false。
    validateAnswerFields(params);
    return { ok: false };
  }
  if (pending.request.type === 'permission') {
    const decision = decisionOf(params);
    const approvalScope = approvalScopeOf(params);
    if (approvalScope === 'workspace') {
      if (decision !== 'allowed-once') {
        throw new HostError('INVALID_PARAMS', '只有明确放行才能保存工作区授权。', {
          rpcCode: -32602,
        });
      }
      if (!(await persistPluginPermission(host, sessionId, pending.request))) {
        throw new HostError(
          'PLUGIN_APPROVAL_UNAVAILABLE',
          '当前能力无法保存工作区授权；请使用单次授权或重新发起调用。',
        );
      }
    }
    return {
      ok: host.answerRequest(sessionId, id, {
        type: 'permission',
        decision,
        ...(approvalScope === undefined ? {} : { approvalScope }),
      }),
    };
  }
  const outcome = optionalString(params, 'outcome');
  if (outcome === undefined) {
    return { ok: false };
  }
  const value = optionalString(params, 'value');
  const choiceId = optionalString(params, 'choiceId');
  const choiceIds = optionalStringArray(params, 'choiceIds');
  return {
    ok: host.answerRequest(sessionId, id, {
      type: 'input',
      outcome: inputOutcomeOf(params),
      ...(value === undefined ? {} : { value }),
      ...(choiceId === undefined ? {} : { choiceId }),
      ...(choiceIds === undefined ? {} : { choiceIds }),
    }),
  };
}

function optionalStringArray(
  params: Record<string, unknown>,
  key: string,
): readonly string[] | undefined {
  const value = params[key];
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    throw new HostError('INVALID_PARAMS', `${key} 必须是字符串数组。`, { rpcCode: -32602 });
  }
  return value;
}

function validateAnswerFields(params: Record<string, unknown>): void {
  if (optionalString(params, 'outcome') !== undefined) {
    inputOutcomeOf(params);
    return;
  }
  decisionOf(params);
  approvalScopeOf(params);
}

function approvalScopeOf(params: Record<string, unknown>): 'workspace' | undefined {
  const value = optionalString(params, 'approvalScope');
  if (value !== undefined && value !== 'workspace') {
    throw new HostError('INVALID_PARAMS', 'approvalScope 非法。', { rpcCode: -32602 });
  }
  return value;
}

function snapshotSeq(host: ToposHost): Map<string, number> {
  return new Map(
    host.sessions.list().map((session) => [session.sessionId, host.currentSeq(session.sessionId)]),
  );
}

function assertSeqUntouched(host: ToposHost, before: Map<string, number>): void {
  for (const [sessionId, seq] of before) {
    if (host.currentSeq(sessionId) !== seq) {
      throw new HostError('SEQ_MUTATED', '控制面写操作不得改动 agent seq。');
    }
  }
}

/**
 * 这一次用哪一档沙箱。
 *
 * **缺省是 `workspace-write`，不是词汇表的第一项、更不是最宽的那一项**：不受限
 * 执行必须是调用方打出来的字，不是我们送的（与命令行 `TOPOS_SANDBOX_MODE` 的
 * 缺省同一条理由）。词汇表本身在 `types.ts`，这里只做校验。
 */
function sandboxOf(params: Record<string, unknown>): SandboxOption {
  const value = optionalString(params, 'sandboxMode') ?? 'workspace-write';
  if (!(SANDBOX_OPTIONS as readonly string[]).includes(value)) {
    throw new HostError(
      'INVALID_PARAMS',
      `sandboxMode 只能是 ${SANDBOX_OPTIONS.join(' / ')} 之一。`,
      { rpcCode: -32602 },
    );
  }
  return value as SandboxOption;
}

function decisionOf(
  params: Record<string, unknown>,
): Extract<ApprovalDecision, 'allowed-once' | 'rejected' | 'cancelled'> {
  const value = requiredString(params, 'decision');
  if (value !== 'allowed-once' && value !== 'rejected' && value !== 'cancelled') {
    throw new HostError('INVALID_PARAMS', 'decision 非法。', { rpcCode: -32602 });
  }
  return value;
}

function inputOutcomeOf(
  params: Record<string, unknown>,
): Extract<InputOutcome, 'answered' | 'cancelled'> {
  const value = requiredString(params, 'outcome');
  if (value !== 'answered' && value !== 'cancelled') {
    throw new HostError('INVALID_PARAMS', 'outcome 非法。', { rpcCode: -32602 });
  }
  return value;
}

/**
 * 日界的时区偏移。**由客户端给，不在这一层读机器状态**——折叠是纯函数，
 * 宿主读一次本机时区就等于同一份日志在两台机器上给出不同的连续天数。
 */
function foldOptionsOf(params: Record<string, unknown>): { timeZoneOffsetMinutes?: number } {
  const offset = params.timeZoneOffsetMinutes;
  return typeof offset === 'number' ? { timeZoneOffsetMinutes: offset } : {};
}

function failure(id: string | number | null, error: unknown): JsonRpcResponse {
  if (isHostError(error)) {
    return rpcFailure(id, error.rpcCode, error.message, { code: error.code });
  }
  const message = error instanceof Error ? error.message : String(error);
  return rpcFailure(id, -32000, message);
}
