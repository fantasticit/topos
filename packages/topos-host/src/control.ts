import {
  describeAsset,
  WORKFLOW_FILE_NAME,
  type ApprovalDecision,
  type InputOutcome,
  type WorkspaceContext,
} from '@topos/core';

import {
  listNamedDirs,
  readAsset,
  workflowPath,
  writeExpert,
  writeSkill,
  writeWorkflow,
} from './assets.js';
import { HostError, isHostError } from './errors.js';
import type { ToposHost } from './host.js';
import {
  asRecord,
  optionalString,
  parseJsonRpc,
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
import { auditPluginText, readEnabledSet, shouldLaunch, writeEnabledSet } from './plugin-state.js';
import { saveUploadFor } from './uploads.js';
import { enforcementOf } from './plugin-tools.js';
import { discoverPlugins, manifestTextOf } from './plugins.js';
import { readVisionId, setVisionModel } from './vision.js';
import type { DesktopAppearance } from './desktop-config.js';
import type { StoredSkin } from './desktop-skins.js';
import { handleTeam } from './team-rpc.js';
import type { JsonRpcRequest, JsonRpcResponse, ModelProfile, SandboxOption } from './types.js';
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
    host.upsertModel(profileOf(params), optionalString(params, 'apiKey')),
  'model.select': (host, params) => host.selectModel(requiredString(params, 'profileId')),
  /*
   * 视觉模型**单独指定**：它是另一次外发（把哪张截图发给谁），不该跟着主力模型走。
   * 读写分成两个方法，是因为界面上它是一格独立的设置，不是模型清单的一个字段。
   */
  'model.vision': async (host) => ({ visionId: await readVisionId(host.process.docs) }),
  'model.set-vision': async (host, params) => {
    const raw = optionalString(params, 'profileId');
    await setVisionModel(host.process.docs, raw ?? null);
    return { visionId: raw ?? null };
  },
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
  ...bindMethods(['plugin.list', 'plugin.audit', 'plugin.enable', 'plugin.disable'], handlePlugin),
  ...bindMethods(['team.list', 'team.blackboard.read'], handleTeam),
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

function createWorkspaceFrom(
  host: ToposHost,
  params: Record<string, unknown>,
): Promise<{ id: string; name: string }> {
  const workspaceId = requiredString(params, 'workspaceId');
  const name = optionalString(params, 'name');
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
  return {
    ok: host.answerRequest(sessionId, id, {
      type: 'input',
      outcome: inputOutcomeOf(params),
      ...(value === undefined ? {} : { value }),
      ...(choiceId === undefined ? {} : { choiceId }),
    }),
  };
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

function sandboxOf(params: Record<string, unknown>): SandboxOption {
  const value = optionalString(params, 'sandboxMode') ?? 'workspace-write';
  if (!(SANDBOX_OPTIONS as readonly string[]).includes(value)) {
    throw new HostError('INVALID_PARAMS', 'sandboxMode 只能是 read-only 或 workspace-write。', {
      rpcCode: -32602,
    });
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

function profileOf(params: Record<string, unknown>): ModelProfile {
  const fill = params.fillUsage;
  return {
    id: requiredString(params, 'id'),
    displayName: requiredString(params, 'displayName'),
    baseUrl: requiredString(params, 'baseUrl'),
    model: requiredString(params, 'model'),
    fillUsage: Array.isArray(fill)
      ? fill.filter((item): item is string => typeof item === 'string')
      : [],
    ...(typeof params.contextWindow === 'number' ? { contextWindow: params.contextWindow } : {}),
    ...(params.usageScope === 'cache-included' || params.usageScope === 'cache-excluded'
      ? { usageScope: params.usageScope }
      : {}),
  };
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
   * 而模型那一侧读的正是 `workspace.skills`。这里从前直接扫工作区目录，于是
   * **界面比模型少看见一大批**：包自带的五个技能、用户装的那些，一个都不显示。
   *
   * 那不会报错，只是界面在说谎——用户以为自己没有技能，模型却在用它们；
   * 或者他装了一个技能，在界面上遍寻不着，以为装失败了。
   *
   * 工作流只有工作区一层，但也走同一个来源：两条取数路径迟早只改一条。
   */
  if (action === 'list') {
    if (kind === 'skill') {
      return describedList(workspace.skills);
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
    return describedList(workspace.experts);
  }
  const name = requiredString(params, 'name');
  if (action === 'read') {
    const body = await loadAsset(workspace, kind, name);
    if (body === null) {
      throw new HostError('ASSET_MISSING', `资产不存在：${kind} / ${name}`);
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

/** 清单里的一条：名字 + 一句话适用时机。 */
interface ListedAsset {
  readonly name: string;
  readonly description?: string;
}

/**
 * 列成 `{ 名字, 描述? }`——**界面要看得见描述，不是只有模型看得见**。
 *
 * 模型那一侧早就有清单（`skillCatalogOf` 把「名字 —— 适用时机」填进系统提示词），
 * 而界面上只有一排 `research`、`reviewing` 这样的标识符：用户看不出每个是干什么的。
 *
 * 两条约束：
 *
 *  1. **某一份读不出来时仍然列出它的名字**（描述缺省）。一份坏掉的技能不该让整份
 *     清单塌掉——那正是"清单突然变短"这类没有任何现象的故障。
 *  2. 抠不出描述**不等于不存在**：工作区里可能躺着用户手写的、没有 frontmatter 的
 *     技能，把它剔掉等于让它彻底消失。
 */
async function describedList(source: {
  list(): Promise<readonly string[]>;
  load(name: string): Promise<string | null>;
}): Promise<ListedAsset[]> {
  const names = await source.list();
  // 串行读会让一个装了几十份技能的工作区在每次开面板时卡住——它们之间没有依赖。
  return Promise.all(
    names.map(async (name) => {
      const body = await source.load(name).catch(() => null);
      const description = body === null ? undefined : describeAsset(body);
      return description === undefined ? { name } : { name, description };
    }),
  );
}

/** 按种类取正文。**三者共用同一批来源**，与模型看到的是同一份。 */
async function loadAsset(
  workspace: WorkspaceContext,
  kind: string,
  name: string,
): Promise<string | null> {
  if (kind === 'skill') {
    return workspace.skills.load(name);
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
    return searchLibrary(workspace.artifacts);
  }
  const id = requiredString(params, 'id');
  if (method === 'library.explain') {
    return explainArtifact(workspace.artifacts, id);
  }
  if (method === 'library.reveal') {
    return revealArtifact(workspace, id);
  }
  const payload = await retrieveArtifact(workspace.artifacts, id);
  if (retrieveHasUrlField(payload)) {
    throw new HostError('CONTRACT', '取回契约不得含 URL 字段。');
  }
  return payload;
}

async function handlePlugin(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const docs = host.process.docs;
  const pluginId = optionalString(params, 'id');
  if (method === 'plugin.list') {
    /*
     * **自带的与用户装的合成一份**（`discoverPlugins`）。
     *
     * 此前这里只扫用户目录，于是插件页永远是 No data——而随包发的那个示例插件躺在
     * 磁盘上没人知道。示例存在的意义就是被看见、被照抄。
     */
    const enabled = await readEnabledSet(docs);
    const found = await discoverPlugins(host.process.layout.pluginsDir, enabled);
    return found.map((one) => ({
      id: one.id,
      enabled: one.enabled,
      bundled: one.bundled,
      ...(one.manifest === undefined
        ? {}
        : {
            name: one.manifest.name,
            description: one.manifest.description,
            capabilities: one.manifest.capabilities,
            tools: (one.manifest.tools ?? []).map((tool) => tool.name),
          }),
      ...(one.error === undefined ? {} : { error: one.error }),
    }));
  }
  if (pluginId === undefined) {
    throw new HostError('INVALID_PARAMS', 'id 必须是非空字符串。', { rpcCode: -32602 });
  }
  /*
   * **按发现器解析包根**，不假定它在用户目录下——自带的那份不在那儿。
   * 此前这里直接按 `<home>/plugins/<id>` 去读，于是自带插件列得出来却审计不了，
   * 用户看到的是「清单读不出来，无法审计，因此不能启用」。
   */
  const text = await manifestTextOf(host.process.layout.pluginsDir, pluginId);
  if (text === undefined) {
    throw new HostError('PLUGIN_NOT_FOUND', `插件 ${pluginId} 不存在。`);
  }
  const audit = await auditPluginText(text);
  if (method === 'plugin.audit') {
    /*
     * 审计不只回清单，还要回**这台机器上哪些声明真的拦得住**。
     *
     * 用户点「启用」是一次授权，而授权的前提是知道这份声明有多少是真的。
     * 出网今天拦不住（`confineEgress` 只有接口没有实现），不说出来的话他的同意
     * 就建立在一个假前提上——那比没有声明更糟。
     */
    return { ...audit, enforcement: enforcementOf(host.process.sandbox, host.process.home) };
  }
  const enabled = new Set(await readEnabledSet(docs));
  if (method === 'plugin.enable') {
    enabled.add(pluginId);
  } else {
    enabled.delete(pluginId);
  }
  await writeEnabledSet(docs, enabled);
  return { id: pluginId, enabled: shouldLaunch(enabled, pluginId) };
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
  };
}

function failWorkspace(): never {
  throw new HostError('NO_WORKSPACE', '没有选中的工作区。');
}

function failure(id: string | number | null, error: unknown): JsonRpcResponse {
  if (isHostError(error)) {
    return rpcFailure(id, error.rpcCode, error.message, { code: error.code });
  }
  const message = error instanceof Error ? error.message : String(error);
  return rpcFailure(id, -32000, message);
}
