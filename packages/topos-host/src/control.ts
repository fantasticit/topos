import { resolveSession, sessionResolveDeadline } from './session-resolve.js';
import { authorizePluginNetwork } from './plugin-network.js';
import { NATIVE_METHODS } from './native/rpc.js';
import {
  deleteArchivedTask,
  listArchivedTasks,
  purgeArchivedTasks,
  unarchiveTask,
} from './archived-tasks.js';
import { steerFrom, submitFrom, updateQueuedFrom } from './session-submit-rpc.js';
import { listSessionEngines } from './session-engines.js';
import { readSessionEngineQuotas } from './session-engine-quota.js';
import { sessionIsEmpty } from './session-empty.js';
import type { ApprovalDecision, InputOutcome } from '@topos/core';

import { ASSET_METHODS, handleAsset } from './asset-rpc.js';
import { STORAGE_METHODS, handleStorage } from './storage/rpc.js';
import { publishStorageProtection } from './storage/protection.js';
import { createTaskWithStorageDefaults } from './storage/new-task.js';
import { listAppearanceThemePacks } from './appearance-theme-packs-rpc.js';
import { BACKGROUND_METHODS, handleBackground } from './background-rpc.js';
import { appearancePatchOf } from './control-appearance-params.js';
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
} from './run-queue.js';
import { listPluginRows, setPluginEnabled, setPluginModel } from './plugin-enablement-rpc.js';
import { pluginManagementMethods } from './plugin-install-rpc.js';
import { modelFavoriteMethods } from './model-favorites.js';
import { localCatalogMethods } from './plugin-local-catalog.js';
import { doctorCheck } from './doctor-check.js';
import { handleModel, MODEL_METHODS } from './model-rpc.js';
import { foldOptionsOf, runInspect, sessionReplay, statsOverview } from './observability-rpc.js';
import { listPluginCommands } from './plugin-command-rpc.js';
import { readPluginSharedCatalog } from './plugin-shared-catalog-rpc.js';
import { callPluginControl } from './plugin-call-rpc.js';
import { closePluginSurface, openPluginSurface, renewPluginSurface } from './plugin-surface.js';
import {
  cancelProcessGrants,
  confirmProcessGrants,
  previewProcessGrants,
  revokeProcessGrants,
} from './process-grant-rpc.js';
import { copyUploadFor, saveUploadFor } from './uploads.js';
import { uploadStreamMethods } from './upload-stream.js';
import { listWorkspaceFilesFor } from './workspace-files.js';
import { searchWorkspaceFilesFor } from './workspace-file-search.js';
import { workspaceBrowserMethods } from './workspace-browser-rpc.js';
import { browseDirectoriesFor } from './directory-browse.js';
import { writeDesktopBoolean as writeBool, writeDesktopConfig } from './desktop-config.js';
import { rememberComposerShortcut } from './composer-shortcut-rpc.js';
import { handleSummon, SUMMON_METHODS } from './summon-rpc.js';
import { forwardSessionQueue, sessionHolderFor } from './session-input-claim.js';
import { handleSecurity, SECURITY_METHODS } from './security-rpc.js';
import { pluginsSettledFor } from './plugin-activation-gate.js';
import type { JsonRpcRequest, JsonRpcResponse, SandboxOption } from './types.js';
import { SANDBOX_OPTIONS } from './types.js';
import { SYSTEM_SERVICE_METHODS } from './system-services-rpc.js';
import { q1TaskMethods } from './q1-task-rpc.js';
import { taskMethods } from './task-rpc.js';
import { turnChangeMethods } from './turn-changes-rpc.js';

/**
 * `signal` 是**调用方**的中止信号（控制面连接断开即中止）；目前只有 `plugin.call` 把它
 * 交给插件 control 的上下文；本地插件检查也接收它以取消在途复制。
 */
export async function dispatchControl(
  host: ToposHost,
  raw: unknown,
  signal?: AbortSignal,
): Promise<JsonRpcResponse> {
  let request: JsonRpcRequest;
  try {
    request = parseJsonRpc(raw);
  } catch (error) {
    return failure(null, error);
  }
  try {
    const execute = async () => {
      await pluginsSettledFor(host, request.method);
      return handle(host, request.method, request.params, signal);
    };
    const result =
      request.method === 'session.resolve'
        ? await sessionResolveDeadline(execute)
        : await execute();
    return rpcSuccess(request.id, result);
  } catch (error) {
    return failure(request.id, error);
  }
}

type MethodHandler = (
  host: ToposHost,
  params: Record<string, unknown>,
  signal?: AbortSignal,
) => Promise<unknown> | unknown;

const METHODS: Record<string, MethodHandler> = {
  ...NATIVE_METHODS,
  ...pluginManagementMethods,
  ...modelFavoriteMethods,
  ...localCatalogMethods,
  ...SYSTEM_SERVICE_METHODS,
  ...taskMethods,
  ...turnChangeMethods,
  ...q1TaskMethods,
  'storage.protection.publish': (host, params, signal) =>
    publishStorageProtection(host, signal, params),
  /*
   * 插件管理面：列出来（受开关管理的行带启用状态与模型指派）、拨一下、给插件声明的模型槽
   * 指派档案。三条都回整张表——拨一个会带着依赖它的那几个一起变。
   */
  'plugin.list': (host) => listPluginRows(host),
  'plugin.set-enabled': setPluginEnabled,
  'plugin.set-model': setPluginModel,
  // 插件贡献的斜杠命令：生效的那张表，加上每一条没生效的理由（`plugin-command-rpc.ts`）。
  'plugin.commands': (host) => listPluginCommands(host),
  'plugin.catalog.read': readPluginSharedCatalog,
  'plugin.network.authorize': authorizePluginNetwork,
  'plugin.call': callPluginControl,
  'plugin.surface.open': (host, params) =>
    openPluginSurface(
      host,
      requiredString(params, 'pluginId'),
      requiredString(params, 'surfaceId'),
    ),
  // 同一会话滑动续期；只在 control 通道上，界面自己续不了自己的命（topos-plugin-surface-retention）。
  'plugin.surface.renew': (host, params) =>
    renewPluginSurface(host, requiredString(params, 'sessionToken')),
  // 吊销，幂等：界面被丢弃时调用，不必等 token 自然过期。
  'plugin.surface.close': (host, params) =>
    closePluginSurface(host, requiredString(params, 'sessionToken')),
  'plugin.process-grants.preview': (host, params) =>
    previewProcessGrants(host, requiredString(params, 'pluginId'), params.requests),
  'plugin.process-grants.confirm': (host, params) =>
    confirmProcessGrants(host, requiredString(params, 'token')).then(() => ({ accepted: true })),
  'plugin.process-grants.cancel': (host, params) => {
    cancelProcessGrants(host, requiredString(params, 'token'));
    return { cancelled: true };
  },
  'plugin.process-grants.revoke': (host, params) =>
    revokeProcessGrants(host, requiredString(params, 'pluginId'), params.requests).then(() => ({
      revoked: true,
    })),
  'workspace.list': (host) => host.listWorkspaces(),
  /*
   * 在文件管理器里打开一个工作区的文件夹。
   *
   * **路径由宿主自己算**（`workspace.scope.root`），客户端只说得出"哪个工作区"——
   * 与资料库插件的「打开位置」同一条裁决：界面传路径等于把「揭示任意路径」这个能力交给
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
   * 旧客户端的单消息上传兼容入口。新界面改用 begin／append／finish 分块路径。
   * 名字与落点仍由宿主决定（见 `ToposHost.saveUpload`）。
   */
  'workspace.upload': (host, params) =>
    saveUploadFor(
      host,
      optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId ?? failWorkspace(),
      requiredString(params, 'name'),
      requiredString(params, 'bytes'),
    ),
  ...uploadStreamMethods,
  /*
   * 同一件事的**走路径**版本：客户端交一条本机绝对路径，内容一个字节都不经过它。
   *
   * 与目录安装类控制同构：webview 里的 `File` 说不出自己在盘上的位置。
   * 原生路径可由宿主直接复制，省去界面的分块读取与传输。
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
   * 用户放进这个工作区的那些文件（`uploads/`）。**与资料库插件的检索是两类东西**：
   * 那一条答的是模型的产出，这一条答的是用户给模型的输入，因此它不认识会话，也不该
   * 被会话过滤（理由全文在 `workspace-files.ts` 的文件头）。
   */
  'workspace.files': (host, params) =>
    listWorkspaceFilesFor(
      host,
      optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId ?? failWorkspace(),
    ),
  /* `@` 引用在整个工作区里按查询检索文件（遵守 .gitignore、有上限与时限）。 */
  'workspace.files.search': (host, params) =>
    searchWorkspaceFilesFor(
      host,
      optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId ?? failWorkspace(),
      params.query === undefined ? '' : requiredText(params, 'query'),
    ),
  ...workspaceBrowserMethods,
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
  'appearance.theme-packs': (host) => listAppearanceThemePacks(host),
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
   * **自动压缩这一档**：本轮策略由 `run-wiring.ts` 作为通用运行事实交给插件 owner，
   * 这里是用户把它关掉的那条路。
   *
   * 它从前是环境变量 `TOPOS_CONTEXT_AUTO_COMPACT`、且不拨即关——桌面客户端的用户
   * 不会去设环境变量，那等于这个功能永远不发生。搬进桌面配置之后读那一侧不必再加
   * 方法：`desktop.settings` 回的就是整份 `DesktopConfig`，这一格跟着一起出去。
   *
   * 与 `plugin.set-model` 同一条路子直接写盘，不经 `ToposHost` 的方法：那份文件
   * 已经顶到有效行上限，而这一下没有任何只有宿主实例才知道的东西。
   */
  'desktop.remember-auto-compact': (host, params) => rememberAutoCompact(host, params),
  'desktop.remember-composer-shortcut': (host, params) => rememberComposerShortcut(host, params),
  'desktop.remember-background': (host, params) =>
    writeBool(host.process.home, 'keepAwake', requiredBoolean(params, 'enabled')),
  'desktop.remember-client-notifications': (host, params) =>
    writeBool(host.process.home, 'clientNotifications', requiredBoolean(params, 'enabled')),
  // **内存里活着的 + 盘上留下的**：只报前者，客户端一重启就看不到昨天的对话了。
  'session.resolve': (host, params) =>
    resolveSession(
      host,
      requiredString(params, 'workspaceId'),
      requiredString(params, 'sessionId'),
    ),
  'session.list': (host, params) => host.listSessions(optionalString(params, 'workspaceId')),
  'session.list-all': (host) => host.listAllSessions(),
  'session.holder': (host, params) =>
    sessionHolderFor(
      host,
      requiredString(params, 'sessionId'),
      optionalString(params, 'workspaceId'),
    ),
  'session.is-empty': (host, params) =>
    sessionIsEmpty(
      host,
      requiredString(params, 'workspaceId'),
      requiredString(params, 'sessionId'),
    ),
  'session.create': (host, params) =>
    createTaskWithStorageDefaults(
      host,
      optionalString(params, 'sessionId'),
      optionalString(params, 'workspaceId'),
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
    sessionsChanged(
      host,
      unarchiveTask(host, {
        sessionId: requiredString(params, 'sessionId'),
        workspaceId: requiredString(params, 'workspaceId'),
      }),
    ),
  'session.delete-archived': (host, params) =>
    sessionsChanged(
      host,
      deleteArchivedTask(host, {
        sessionId: requiredString(params, 'sessionId'),
        workspaceId: requiredString(params, 'workspaceId'),
      }),
    ),
  'session.purge-archived': (host, params) =>
    sessionsChanged(host, purgeArchivedTasks(host, optionalString(params, 'workspaceId'))),
  // 强制接管：抢一把被别端握着的会话锁。**用户显式点头才走这条**，见 `takeoverSession`。
  'session.takeover': (host, params) => host.takeoverSession(requiredString(params, 'sessionId')),
  'session.submit': (host, params) => submitFrom(host, params, sandboxOf(params)),
  // 运行中插话：不收即 `accepted: false`，调用方改走 `session.submit` 排队（`run-steer.ts`）。
  'session.steer': steerFrom,
  // 插件声明的整会话执行引擎贡献的模型行（宿主补拥有者与引擎标识）。
  'session.engines.list': listSessionEngines,
  // 同一批引擎的来源额度快照（只调声明了额度 control 的那些；宿主补拥有者与引擎标识）。
  'session.engines.quota': readSessionEngineQuotas,
  'session.interrupt': interruptFrom,
  /*
   * **后台进程那两条。** 它们不在 `session.interrupt` 的语义里，这一点刻意与
   * `session-pools.ts` 文件头那张表一致：按停说的是「这一轮别干了」，而长驻进程的
   * 全部意义就是活过这一轮。用户要停掉某一条，必须是他指名道姓点的那一条。
   *
   * 整段论证（为什么是问答不是推送、为什么只读那条不许造池子）在 `background-rpc.ts`
   * 的文件头。这里只负责把两个名字接上。
   */
  ...Object.fromEntries(
    BACKGROUND_METHODS.map((method) => [
      method,
      (host: ToposHost, params: Record<string, unknown>) => handleBackground(host, method, params),
    ]),
  ),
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
  'session.queue.update': (host, params) => updateQueuedFrom(host, params),
  'session.queue.edit.start': (host, params) =>
    beginQueuedEdit(host, requiredString(params, 'sessionId'), requiredString(params, 'id')),
  'session.queue.edit.cancel': (host, params) =>
    cancelQueuedEdit(host, requiredString(params, 'sessionId'), requiredString(params, 'id')),
  'session.queue.promote': (host, params) =>
    promoteQueued(host, requiredString(params, 'sessionId'), requiredString(params, 'id')),
  ...bindMethods(MODEL_METHODS, handleModel),
  ...bindMethods(STORAGE_METHODS, handleStorage),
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
      // 读派生会话的执行记录时由入口声明来处，宿主据此做结构校验（design §23.10）。
      parentSessionId: optionalString(params, 'parentSessionId'),
      ownerPluginId: optionalString(params, 'ownerPluginId'),
    }),
  /*
   * **召唤六条**（`topos-expert-market` 第 8 步；开放召唤引用，硬切 C6-3）：列出可召唤的 /
   * 召唤一个 / 取消召唤 / 读当前带着谁 / 删除 / 取头像。读写的是**同一个会话字段**
   * （`session-summon.ts`），互斥是那个字段只有一个位置，不是两处各判一次。
   */
  ...bindMethods(SUMMON_METHODS, handleSummon),
};

function bindMethods(
  names: readonly string[],
  run: (host: ToposHost, method: string, params: Record<string, unknown>) => Promise<unknown>,
): Record<string, MethodHandler> {
  return Object.fromEntries(
    names.map((method) => [method, (host, params) => run(host, method, params)]),
  );
}

async function handle(
  host: ToposHost,
  method: string,
  rawParams: unknown,
  signal: AbortSignal | undefined,
): Promise<unknown> {
  const params = rawParams === undefined ? {} : asRecord(rawParams, 'params');
  // 本会话的认领者自带队列时，队列控制面整个转给它；别的插件拿不到这条会话的队列。
  const forwarded = await forwardSessionQueue(host, method, params);
  if (forwarded !== undefined) {
    return forwarded;
  }
  const run = METHODS[method];
  if (run === undefined) {
    throw new HostError('UNKNOWN_METHOD', `未知方法 ${method}`, { rpcCode: -32601 });
  }
  return run(host, params, signal);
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
  return sessionsChanged(
    host,
    host
      .archiveSession(requiredString(params, 'sessionId'))
      .then(() => ({ archived: true as const })),
  );
}

/**
 * 任务清单变了（归档、恢复、永久删除）：成功之后广播一次失效。
 *
 * 同一个后台服务可能同时连着好几扇窗口（主窗口与只放一条任务的任务窗口）；发起的那扇
 * 自己会重读，别的窗口只能靠这一条才知道。失败的不广播——清单没变。
 */
async function sessionsChanged<T>(host: ToposHost, done: Promise<T>): Promise<T> {
  const result = await done;
  host.emitCatalog('sessions');
  return result;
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
 * 外观补丁逐项挑，坏的一项当没给；空字体也不会落成空的 `font-family`。
 */
function failure(id: string | number | null, error: unknown): JsonRpcResponse {
  if (isHostError(error)) {
    return rpcFailure(id, error.rpcCode, error.message, { ...error.details, code: error.code });
  }
  const message = error instanceof Error ? error.message : String(error);
  return rpcFailure(id, -32000, message);
}
