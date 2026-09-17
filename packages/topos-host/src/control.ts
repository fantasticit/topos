import {
  deleteArchivedTask,
  listArchivedTasks,
  purgeArchivedTasks,
  unarchiveTask,
} from './archived-tasks.js';
import { handleLibrary } from './library-control.js';
import { handleAssistant, ASSISTANT_METHODS } from './assistants/rpc.js';
import { submitFrom } from './session-submit-rpc.js';
import { builtinControls } from './plugin-controls.js';
import { handleConnector, CONNECTOR_METHODS } from './connectors/rpc.js';
import type { ApprovalDecision, InputOutcome } from '@topos/core';

import { ASSET_METHODS, handleAsset } from './asset-rpc.js';
import { failWorkspace, HostError, isHostError } from './errors.js';
import type { ToposHost } from './host.js';
import {
  asRecord,
  optionalString,
  optionalStringArray,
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
import { handleModel, MODEL_METHODS } from './model-rpc.js';
import { foldOptionsOf, runInspect, sessionReplay, statsOverview } from './observability-rpc.js';
import {
  approveKernelPlugin,
  listKernelPlugins,
  removeKernelPlugin,
  revokeKernelPlugin,
} from './kernel-trust.js';
import { listPluginCommands } from './plugin-command-rpc.js';
import { copyUploadFor, saveUploadFor } from './uploads.js';
import { listWorkspaceFilesFor } from './workspace-files.js';
import { browseDirectoriesFor } from './directory-browse.js';
import { installSkillArchive, installSkillFromDir } from './skill-install-rpc.js';
import { dormantExpertSkills } from './expert-package-skills.js';
import { writeDesktopBoolean as writeBool, writeDesktopConfig } from './desktop-config.js';
import type { DesktopAppearance } from './desktop-config.js';
import { rememberComposerShortcut } from './composer-shortcut-rpc.js';
import { contextUsage } from './context-usage-rpc.js';
import { pickThemeExtras, type StoredSkin } from '@topos/plugin-app-theme';
import { handleTeam } from './team-rpc.js';
import { AGENT_METHODS, handleAgent } from './agent-rpc.js';
import { handleSummon, SUMMON_METHODS } from './summon-rpc.js';
import { handleMemory, MEMORY_METHODS } from './memory-rpc.js';
import { handleMcp, MCP_METHODS } from './mcp-rpc.js';
import {
  EXTERNAL_AGENT_METHODS,
  handleExternalAgent,
  externalSelectionOf,
} from './external-agent-rpc.js';
import { externalQueueControl } from './external-agent-queue.js';
import { handleSecurity, recordLegacyMcpAuthorization, SECURITY_METHODS } from './security-rpc.js';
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
  'workspace.rename': (host, params) =>
    host.renameWorkspace(requiredString(params, 'workspaceId'), requiredString(params, 'name')),
  'workspace.remove': (host, params) => host.removeWorkspace(requiredString(params, 'workspaceId')),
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
  /*
   * 同一件事的**走路径**版本：客户端交一条本机绝对路径，内容一个字节都不经过它。
   *
   * 与 `skill.install-dir` 同构，理由也一样：webview 里的 `File` 说不出自己在盘上
   * 的位置，于是内容那条路要把整份文件读成 base64 塞进单帧 JSON-RPC——一份 200 MB
   * 的附件在那条路上会把界面卡死、把 webview 撑到被系统按内存杀掉。
   *
   * **这条收的是渲染层给的任意路径**，那个能力边界是怎么判的写在 `uploads.ts` 里
   * `copyUploadTo` 的头注释（一句话：边界不是这一条新开的，而此处做得到的收紧
   * 只有「只收普通文件」这一件）。
   */
  'workspace.upload-path': (host, params) =>
    copyUploadFor(
      host,
      optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId ?? failWorkspace(),
      requiredString(params, 'source'),
    ),
  /*
   * 用户放进这个工作区的那些文件（`uploads/`）。**与 `library.search` 是两类东西**：
   * 那一条答的是模型的产出，这一条答的是用户给模型的输入，因此它不认识会话，也不该
   * 被会话过滤（理由全文在 `workspace-files.ts` 的文件头）。
   */
  'workspace.files': (host, params) =>
    listWorkspaceFilesFor(
      host,
      optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId ?? failWorkspace(),
    ),
  /*
   * **本机目录的一层只读列举**，给浏览器里那条目录选择的降级路用。
   *
   * 它不属于 `workspace.*`：那一批答的都是「这个工作区里的什么」，而这一条答的是
   * 「这台机器上这个目录下面有哪些目录」，连工作区都可以没有。只回目录名与绝对
   * 路径，**没有文件、没有内容**；能看到哪儿为止、这道闸买到了什么没买到什么，
   * 整段写在 `directory-browse.ts` 的文件头上。
   */
  'path.browse': (host, params) => browseDirectoriesFor(host, params),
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
  'desktop.remember-background': (host, params) =>
    writeBool(host.process.home, 'keepAwake', requiredBoolean(params, 'enabled')),
  'desktop.remember-client-notifications': (host, params) =>
    writeBool(host.process.home, 'clientNotifications', requiredBoolean(params, 'enabled')),
  'desktop.skin.save': (host, params) => host.saveSkin(storedSkinOf(params)),
  'desktop.skin.list': (host) => host.listSkins(),
  'desktop.skin.remove': (host, params) => host.removeSkin(requiredString(params, 'id')),
  // **内存里活着的 + 盘上留下的**：只报前者，客户端一重启就看不到昨天的对话了。
  'session.list': (host, params) => host.listSessions(optionalString(params, 'workspaceId')),
  'session.list-all': (host) => host.listAllSessions(),
  'session.create': (host, params) =>
    host.createSession(
      optionalString(params, 'sessionId'),
      optionalString(params, 'workspaceId'),
      externalSelectionOf(params.engine),
    ),
  'session.archive': archiveSessionFrom,
  /*
   * **归档页那四条。** 归档只打标记之后，被标记的那一批需要一个去处：
   * 列出来、放回去、彻底删掉、按当前范围清空（`archived-tasks.ts`）。
   *
   * `workspaceId` 在列与清这两条上**可选，缺席即全部工作区**——界面上那个范围选择器
   * 的两档就是这个可选性，而「全部删除」删的必须正好是此刻列表里的那些。
   * 删与恢复这两条要求点名工作区：它们动的是具体一条会话，猜一个工作区等于猜要删谁。
   */
  'session.list-archived': (host, params) =>
    listArchivedTasks(host, optionalString(params, 'workspaceId')),
  'session.unarchive': (host, params) =>
    unarchiveTask(host, {
      sessionId: requiredString(params, 'sessionId'),
      workspaceId: requiredString(params, 'workspaceId'),
    }),
  'session.delete-archived': (host, params) =>
    deleteArchivedTask(host, {
      sessionId: requiredString(params, 'sessionId'),
      workspaceId: requiredString(params, 'workspaceId'),
    }),
  'session.purge-archived': (host, params) =>
    purgeArchivedTasks(host, optionalString(params, 'workspaceId')),
  // 强制接管：抢一把被别端握着的会话锁。**用户显式点头才走这条**，见 `takeoverSession`。
  'session.takeover': (host, params) => host.takeoverSession(requiredString(params, 'sessionId')),
  'session.submit': (host, params) => submitFrom(host, params, sandboxOf(params)),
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
  ...bindMethods(MODEL_METHODS, handleModel),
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
  ...bindMethods(ASSET_METHODS, handleAsset),
  ...bindMethods(
    [
      'library.search',
      'library.search-all',
      'library.explain',
      'library.retrieve',
      'library.thumbnail',
      'library.attach',
      'library.reveal',
      'library.delete',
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
   * 说出来，理由与形状写在 `automation-rpc.ts` 与 `@topos/plugin-automation` 的
   * `node/wiring.ts` 文件头。
   */
  ...Object.assign(
    {},
    ...builtinControls.map((control) => bindMethods(control.methods, control.handle)),
  ),
  // 诊断信息导出三条：挑、导、揭示。此前叫 `automation.export`，改名的理由与形状
  // 都写在 `diagnostics-rpc.ts` 的文件头（包里如今装着手工开的对话正文）。
  ...bindMethods(DIAGNOSTICS_METHODS, handleDiagnostics),
  // 设置里的长期记忆管理：用户级与工作区级共用这一组读写入口。
  ...bindMethods(MEMORY_METHODS, handleMemory),
  // MCP 配置与 CLI 共读用户级 config.json；列表和回执始终经过秘密脱敏。
  ...bindMethods(MCP_METHODS, handleMcp),
  ...bindMethods(EXTERNAL_AGENT_METHODS, handleExternalAgent),
  ...bindMethods(CONNECTOR_METHODS, handleConnector),
  ...bindMethods(ASSISTANT_METHODS, handleAssistant),
  ...bindMethods(SECURITY_METHODS, handleSecurity),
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
  'session.context-usage': (host, params) =>
    contextUsage(host, {
      sessionId: requiredString(params, 'sessionId'),
      workspaceId: requiredString(params, 'workspaceId'),
    }),
  ...bindMethods(
    ['team.list', 'team.current', 'team.select', 'team.save', 'team.read', 'team.blackboard.read'],
    handleTeam,
  ),
  ...bindMethods(AGENT_METHODS, handleAgent),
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
  const external = await externalQueueControl(host, method, params);
  if (external !== undefined) {
    return external;
  }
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
    const candidateId = optionalString(params, 'candidateId');
    const approvalScope = approvalScopeOf(params);
    if (approvalScope === 'workspace') {
      if (decision !== 'allowed-once' || !isMcpPermission(pending.request)) {
        throw new HostError('INVALID_PARAMS', '工作区持续授权仅适用于 MCP 工具放行。', {
          rpcCode: -32602,
        });
      }
      const toolName = pending.request.violation.tool;
      if (!(await host.mcpWorkspaceApprovals.allowTool(sessionId, toolName))) {
        throw new HostError(
          'MCP_APPROVAL_UNAVAILABLE',
          '无法保存此工作区的 MCP 授权；请重新发起工具调用后再试。',
        );
      }
      await recordLegacyMcpAuthorization(host, sessionId, pending.request.violation);
    }
    return {
      ok: host.answerRequest(sessionId, id, {
        type: 'permission',
        decision,
        ...(candidateId === undefined ? {} : { candidateId }),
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

function validateAnswerFields(params: Record<string, unknown>): void {
  if (optionalString(params, 'outcome') !== undefined) {
    inputOutcomeOf(params);
    return;
  }
  decisionOf(params);
  optionalString(params, 'candidateId');
  approvalScopeOf(params);
}

function approvalScopeOf(params: Record<string, unknown>): 'workspace' | undefined {
  const value = optionalString(params, 'approvalScope');
  if (value !== undefined && value !== 'workspace') {
    throw new HostError('INVALID_PARAMS', 'approvalScope 非法。', { rpcCode: -32602 });
  }
  return value;
}

function isMcpPermission(request: {
  readonly violation: { readonly kind: string; readonly scope?: string };
}): request is {
  readonly violation: { readonly kind: 'host.tool'; readonly scope: 'mcp'; readonly tool: string };
} {
  return request.violation.kind === 'host.tool' && request.violation.scope === 'mcp';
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
 * **缺省保持 `danger-full-access`**，与桌面端和 CLI 的产品默认一致。
 * 本函数只解析执行档位；是否需要人工审批由运行时结合实际运行模式和审批策略裁决。
 * 词汇表本身在 `types.ts`，这里只做校验。
 */
function sandboxOf(params: Record<string, unknown>): SandboxOption {
  const value = optionalString(params, 'sandboxMode') ?? 'danger-full-access';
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
 * 外观补丁。**逐项挑、坏的一项当没给**：对面是界面，可能是旧版（少几格）或新版
 * （多几格），整块 `as` 会让一个坏字段把整次记忆作废。字符串那几格走 `optionalString`
 * ——它对**非空**有要求，而"把字体设成空串"确实该被挡住，不该落成空的 `font-family`。
 */
function appearancePatchOf(params: Record<string, unknown>): DesktopAppearance {
  const text = (key: 'font' | 'skinId' | 'monoFont'): Record<string, string> => {
    const value = optionalString(params, key);
    return value === undefined ? {} : { [key]: value };
  };
  const number = (key: 'typeSize' | 'codeSize'): Record<string, number> =>
    typeof params[key] === 'number' ? { [key]: params[key] } : {};
  const scheme = params.scheme === 'light' || params.scheme === 'dark' ? params.scheme : undefined;
  const motion = params.motion;
  return {
    ...(scheme === undefined ? {} : { scheme }),
    ...(motion === 'system' || motion === 'reduce' ? { motion } : {}),
    ...text('font'),
    ...text('skinId'),
    ...text('monoFont'),
    ...number('typeSize'),
    ...number('codeSize'),
    ...(typeof params.fontSmoothing === 'boolean' ? { fontSmoothing: params.fontSmoothing } : {}),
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

function failure(id: string | number | null, error: unknown): JsonRpcResponse {
  if (isHostError(error)) {
    return rpcFailure(id, error.rpcCode, error.message, { ...error.details, code: error.code });
  }
  const message = error instanceof Error ? error.message : String(error);
  return rpcFailure(id, -32000, message);
}
