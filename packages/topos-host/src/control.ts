import {
  WORKFLOW_FILE_NAME,
  type ApprovalDecision,
  type InputOutcome,
  type WorkspaceContext,
} from '@topos/core';
import { artifactLibraryFor } from '@topos/plugin-artifact';
import { workspaceSkillSource } from '@topos/plugin-skill';

import {
  listExpertsForUi,
  listNamedDirs,
  readAsset,
  workflowPath,
  writeExpert,
  writeSkill,
  writeWorkflow,
} from './assets.js';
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
import {
  artifactQueryOf,
  explainArtifact,
  retrieveArtifact,
  retrieveHasUrlField,
  revealArtifact,
  searchLibrary,
} from './library-rpc.js';
import { revealWorkspace } from './reveal.js';
import { handleCapability } from './capability-rpc.js';
import { AUTOMATION_METHODS, handleAutomation } from './automation-rpc.js';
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
import { installSkillArchive, installSkillFromDir } from './skill-install-rpc.js';
import { removableSkillOriginOf, removeSkill } from './asset-remove-rpc.js';
import { describedList } from './asset-list.js';
import { dormantExpertSkills } from './expert-package-skills.js';
import { writeDesktopConfig, type DesktopAppearance } from './desktop-config.js';
import { rememberComposerShortcut } from './composer-shortcut-rpc.js';
import { pickThemeExtras, type StoredSkin } from '@topos/plugin-app-theme';
import { handleTeam } from './team-rpc.js';
import { handleSummon, SUMMON_METHODS } from './summon-rpc.js';
import { handleMemory, MEMORY_METHODS } from './memory-rpc.js';
import { handleMcp, MCP_METHODS } from './mcp-rpc.js';
import type { JsonRpcRequest, JsonRpcResponse, SandboxOption } from './types.js';
import { SANDBOX_OPTIONS } from './types.js';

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
  'desktop.remember-appearance': (host, params) =>
    host.rememberAppearance(appearancePatchOf(params)),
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
  'desktop.skin.save': (host, params) => host.saveSkin(storedSkinOf(params)),
  'desktop.skin.list': (host) => host.listSkins(),
  'desktop.skin.remove': (host, params) => host.removeSkin(requiredString(params, 'id')),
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
  ...bindMethods(
    [
      'skill.list',
      'skill.read',
      'skill.write',
      'skill.remove',
      'expert.list',
      'expert.read',
      'expert.write',
      'workflow.list',
      'workflow.read',
      'workflow.write',
    ],
    handleAsset,
  ),
  ...bindMethods(
    [
      'library.search',
      'library.search-all',
      'library.explain',
      'library.retrieve',
      'library.reveal',
    ],
    handleLibrary,
  ),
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
  'plugin.kernel.commands': (host) => listPluginCommands(host),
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
  /*
   * **定时任务五条**：列 / 读 / 存 / 删 / 看某一条的运行记录。
   *
   * 每一条的回执都带着「后台服务在不在」，而那个答案是**推导出来的**：桌面宿主
   * （`main.ts`）装了探针、调度主循环真的在推进，于是它答"在"；命令行那一路没有
   * 后台服务这回事，于是它答 `unavailable`——**存得进去、但不会跑**。这句话由那一格
   * 说出来，理由与形状写在 `automation-rpc.ts` 与 `automation/wiring.ts` 的文件头。
   */
  ...bindMethods(AUTOMATION_METHODS, handleAutomation),
  // 设置里的长期记忆管理：用户级与工作区级共用这一组读写入口。
  ...bindMethods(MEMORY_METHODS, handleMemory),
  // MCP 配置与 CLI 共读用户级 config.json；列表和回执始终经过秘密脱敏。
  ...bindMethods(MCP_METHODS, handleMcp),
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
  ...bindMethods(
    ['team.list', 'team.current', 'team.select', 'team.read', 'team.blackboard.read'],
    handleTeam,
  ),
  /*
   * **召唤四条**（`topos-expert-market` 第 8 步）：列出可召唤的 / 召唤一个 /
   * 取消召唤 / 读当前带着谁。
   *
   * 与 `team.*` 并存而不是替掉它：那一批今天的语义是"这一段带哪个团队"，回的是
   * 一个团队名；召唤多出来的那半件事（带着一位**专家**说话）它说不出口，而硬塞进
   * 同一个字段的后果是旧界面拿一个专家名去 `team.read`，画出一张打不开的卡。
   *
   * 两批方法读写的是**同一个会话字段**（`session-team.ts` 那个判别联合），因此
   * 它们不可能给出互相矛盾的答案——互斥是那个字段只有一个位置，不是两处各判一次。
   */
  ...bindMethods(SUMMON_METHODS, handleSummon),
  /*
   * 装一份技能。**两条来路，一个落点**（`<AGENT_HOME>/skills`，见 `skill-install-rpc.ts`）。
   *
   * `force` 缺省是 `false`：**同名不静默覆盖**。技能是用户自己攒的东西，一次手滑的
   * 重装把他改过的正文抹掉，盘上不留任何痕迹。要覆盖得客户端显式说出来——而客户端
   * 那一侧要先问过人（界面上是一个必须勾的确认）。
   */
  'skill.install-archive': (host, params) =>
    installSkillArchive(host, {
      name: requiredString(params, 'name'),
      bytes: requiredString(params, 'bytes'),
      force: params.force === true,
      as: optionalString(params, 'as'),
    }),
  'skill.install-dir': (host, params) =>
    installSkillFromDir(host, {
      source: requiredString(params, 'source'),
      force: params.force === true,
      as: optionalString(params, 'as'),
    }),
  /*
   * **技能页上那句「另有 N 个技能随已装专家提供，召唤后可用」的数据。**
   *
   * 这一条是第 5 步那个裁决的**必要配套，不是装饰**：自带技能跟着主人走之后，
   * 用户装了一个专家却在技能页上遍寻不着他的技能，而他的动作是去技能页找，
   * 不是去专家详情里找——把答案放在他不会去的地方等于没放。
   *
   * **单独一条方法，不是往 `skill.list` 上加字段**：那一条今天返回的是一个数组，
   * 改成对象会当场打断已经在用它的界面。而这两批东西本来就不是一回事——`skill.list`
   * 列的是「此刻取得到的」，这一条列的是「装着但这一刻看不见的」。
   */
  'skill.dormant': (host) => dormantExpertSkills(host),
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
    throw new HostError('UNKNOWN_METHOD', `未知方法 ${method}`, { rpcCode: -32601 });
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
    return {
      ok: host.answerRequest(sessionId, id, { type: 'permission', decision: decisionOf(params) }),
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

async function handleAsset(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const workspace = await host.workspaceOf(
    optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId ?? failWorkspace(),
  );
  const paths = workspace.scope.paths;
  const [kind, action] = method.split('.') as [string, string];
  /*
   * **列与读都走工作区上下文的来源，不直接扫目录。**
   *
   * 技能与专家是三层叠起来的（包自带 → 用户级 `~/.topos/skills` → 工作区级），
   * 而模型那一侧读的正是 `workspaceSkillSource(workspace)`（技能外置之后那三层住在
   * `@topos/plugin-skill` 里，core 的 `WorkspaceContext.skills` 已经没了）。
   * 这里从前直接扫工作区目录，于是
   * **界面比模型少看见一大批**：包自带的五个技能、用户装的那些，一个都不显示。
   *
   * 那不会报错，只是界面在说谎——用户以为自己没有技能，模型却在用它们；
   * 或者他装了一个技能，在界面上遍寻不着，以为装失败了。
   *
   * 工作流只有工作区一层，但也走同一个来源：两条取数路径迟早只改一条。
   */
  if (action === 'list') {
    if (kind === 'skill') {
      return describedList(workspaceSkillSource(workspace), async (name) => {
        const origin = await removableSkillOriginOf(host, workspace, name);
        return origin === undefined ? {} : { origin, removable: true as const };
      });
    }
    if (kind === 'workflow') {
      /*
       * **工作流仍然扫目录，不走 `workflows.list()`。**
       *
       * 两条理由，都不是随手定的：
       *
       *  1. 那个来源返回 `{ diagnostics, metas }` 而不是名字数组——它是给模型准备的；
       *  2. 它**整份校验并过滤掉坏模板**。对模型那是对的（选中一个坏的只会在
       *     `workflow_start` 才炸），对界面正好相反：**用户得看得见那份坏的才能去修它**。
       *
       * 工作流也没有三层叠加的问题（只有工作区一层），所以扫目录这条路仍然成立。
       */
      return listNamedDirs(host.process.docs, paths.workflows, WORKFLOW_FILE_NAME);
    }
    /*
     * **专家不走 `describedList`**：它抠的是 `description`，而那是**模型面**
     * （`topos-expert-market` D1）——「只读，不改动任何文件」这句要写清边界给模型看，
     * 卡片上放不下。这一路走展示面，`displayDescription` 没写就逐字回退到
     * `description`，于是 8 份内置资产一个字不改，界面上与今天逐字一样。
     */
    return listExpertsForUi(workspace.experts);
  }
  const name = requiredString(params, 'name');
  if (action === 'remove') {
    if (kind !== 'skill') {
      throw new HostError('UNKNOWN_METHOD', `未知方法 ${method}`, { rpcCode: -32601 });
    }
    return removeSkill(host, workspace, name);
  }
  if (action === 'read') {
    const body = await loadAsset(workspace, kind, name);
    if (body === null) {
      /*
       * 三段式（`rules/user-facing-copy.md`）。此前这里只有第一段，而且把 `kind`
       * 这个内部键原样抛给了用户——屏幕上是「资产不存在：skill / research」，
       * 一半中文一半代码。
       */
      throw new HostError(
        'ASSET_MISSING',
        `找不到名为 ${name} 的${assetKindLabelOf(kind)}，无法打开它的正文。` +
          '它可能已被删除或改名。请返回列表刷新后重新选择。',
      );
    }
    return { name, body };
  }
  const body = requiredString(params, 'body');
  if (kind === 'skill') {
    await writeSkill(host.process.docs, paths, name, body);
  } else if (kind === 'expert') {
    await writeExpert(host.process.docs, paths, name, body);
  } else {
    await writeWorkflow(host.process.docs, paths, name, body);
  }
  return { name };
}

/**
 * 资产种类的**中文名**。`skill` / `expert` / `workflow` 是路由键，不是产品词汇
 * （`rules/user-facing-copy.md` 第一条禁令）。
 *
 * 认不出的落回「资产」而不是原样吐那个键：这条路由只有这三种，多出第四种时用户读到
 * 一个笼统但读得懂的词，比读到一个英文标识强。
 */
function assetKindLabelOf(kind: string): string {
  if (kind === 'skill') {
    return '技能';
  }
  if (kind === 'expert') {
    return '专家';
  }
  return kind === 'workflow' ? '流程' : '资产';
}

/** 按种类取正文。**三者共用同一批来源**，与模型看到的是同一份。 */
async function loadAsset(
  workspace: WorkspaceContext,
  kind: string,
  name: string,
): Promise<string | null> {
  if (kind === 'skill') {
    return workspaceSkillSource(workspace).load(name);
  }
  if (kind === 'expert') {
    return workspace.experts.load(name);
  }
  // 工作流按路径读：坏模板也要读得出来，用户才改得动它。
  return readAsset(workspace.process.docs, workflowPath(workspace.scope.paths, name)).catch(
    () => null,
  );
}

async function handleLibrary(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  /*
   * **跨工作空间那一档在取工作区之前分流。**
   *
   * 它问的是"这个用户做过什么"，与当前选中哪个工作空间无关；先去 `workspaceOf`
   * 会让一个没选过工作区的客户端拿到 `NO_WORKSPACE`，而它要的东西本来就不属于
   * 任何单个工作区。
   */
  if (method === 'library.search-all') {
    return host.searchAllArtifacts(artifactQueryOf(params));
  }
  const workspace = await host.workspaceOf(
    optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId ?? failWorkspace(),
  );
  if (method === 'library.search') {
    // 工作区根一起递进去：没有它就答不出「交付目录里那个文件还在不在」。
    return searchLibrary(artifactLibraryFor(workspace), workspace.scope.root);
  }
  const id = requiredString(params, 'id');
  if (method === 'library.explain') {
    return explainArtifact(artifactLibraryFor(workspace), id);
  }
  if (method === 'library.reveal') {
    return revealArtifact(workspace, id);
  }
  const payload = await retrieveArtifact(artifactLibraryFor(workspace), id);
  if (retrieveHasUrlField(payload)) {
    throw new HostError('CONTRACT', '取回契约不得含 URL 字段。');
  }
  return payload;
}

function appearancePatchOf(params: Record<string, unknown>): DesktopAppearance {
  const typeSize = typeof params.typeSize === 'number' ? params.typeSize : undefined;
  const scheme = params.scheme === 'light' || params.scheme === 'dark' ? params.scheme : undefined;
  return {
    ...(scheme === undefined ? {} : { scheme }),
    ...(optionalString(params, 'font') === undefined
      ? {}
      : { font: optionalString(params, 'font') }),
    ...(typeSize === undefined ? {} : { typeSize }),
    ...(optionalString(params, 'skinId') === undefined
      ? {}
      : { skinId: optionalString(params, 'skinId') }),
  };
}

function storedSkinOf(params: Record<string, unknown>): StoredSkin {
  const colors = asRecord(params.colors, 'colors');
  return {
    schemaVersion: 1,
    id: requiredString(params, 'id'),
    name: requiredString(params, 'name'),
    origin: 'user',
    appearance: params.appearance === 'dark' ? 'dark' : 'light',
    /*
     * **`null` 是「没有壁纸」，不是非法参数。**
     *
     * `desktop.skin.list` 回的就是这个形状（`readUserSkin` 把没有壁纸的那份读成
     * `hero: null`），而客户端最自然的一条路正是「列出来、改两笔、再存回去」。
     * 从前这里只写 `optionalString(...) ?? null`——那句 `?? null` 永远轮不到执行，
     * 因为 `optionalString` 撞上 `null` 先抛了：一份合法的皮肤原样存回去会被拒，
     * 而用户看到的只是「存不下去」。
     */
    hero: params.hero === null ? null : (optionalString(params, 'hero') ?? null),
    colors: {
      accent: requiredString(colors, 'accent'),
      secondary: requiredString(colors, 'secondary'),
      surface: requiredString(colors, 'surface'),
      text: requiredString(colors, 'text'),
    },
    /*
     * **排版与色调那四组要原样带过去。**
     *
     * 界面最自然的一条路是「列出来、改两笔、再存回去」（`pushAppearance` 就是
     * `desktop.skin.save({ ...state.skin })`）。这里挑不干净的话，用户在设置里动一下
     * 字号，模型刚给这套主题配的等宽字体就被那次保存悄悄抹掉了——盘上不留痕迹，
     * 界面上也没有一个字。挑的规矩由插件那一份（`pickThemeExtras`）说了算，
     * 值合不合规随后由 `writeUserSkin` 判，这里不重写一遍。
     */
    ...pickThemeExtras(params),
  };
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
