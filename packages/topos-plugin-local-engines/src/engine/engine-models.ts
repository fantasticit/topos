/**
 * **两款本机程序的模型目录 → 下拉里的引擎行。**
 *
 * - Codex：app-server `model/list`（schema `ModelListParams` / `ModelListResponse`，按 `nextCursor`
 *   翻页；录制 `codex-catalog-1796131557528.jsonl`）。**行为待 12-03 实测**：主目录下、只发
 *   `initialize` + `model/list` 时是否出网未证（`slices/p1-0.md` §2）。
 * - Claude Code：没有列模型的子命令，模型目录只在 stream-json 初始化应答里（SDK 类型
 *   `SDKControlInitializeResponse.models`，录制 `claude-catalog-1796132881724.jsonl`）。启动参数就是
 *   SDK 自己用的前五个（`--output-format stream-json --verbose --input-format stream-json`），清单为它
 *   在检查请求里加了这条前缀（不尾随）。
 *
 * 两条一次性读取都只走**检查请求**（主目录、不联网、不尾随），不碰运行请求。Codex 另有常驻宿主
 * （P2-6，`providers/codex-thread.ts`）：该用户已有可用的常驻 app-server 时，列模型直接用它的目录
 * （{@link codexModelRows}），不再另起进程；没有时才走这里的一次性检查进程，不为列模型起常驻进程。
 * 行的来源分组只在这里配：Codex → OpenAI，Claude Code → Anthropic。
 */
import type { SessionEnginePermission } from '@topos/plugin-contract';

import { processDenialOf } from '../failure-cause.js';
import { JsonLines } from '../json-lines.js';
import type { DuplexProcess, ProcessSupervisor } from '../ports.js';
import { readCodexModels } from '../providers/codex-models.js';
import { JsonRpc } from '../providers/json-rpc.js';
import { errorText, providerEnvironment, record } from '../providers/shared.js';
import { engineModelRef, type ExternalEngine } from './engines.js';

/** 交给宿主 `session.engines.list` 的一行；宿主再补 `owner` 与 `engineId`。 */
export interface EngineModelRow {
  readonly ref: string;
  readonly displayName: string;
  readonly sourceId: string;
  readonly sourceTitle: string;
  readonly sourceKind: string;
  readonly ready: boolean;
  readonly permissionLevels: readonly SessionEnginePermission[];
  /** 用户在设置页定的新任务默认档（E9），只在本行可用档之内才带。 */
  readonly defaultPermission?: SessionEnginePermission;
  /** 缺省即未知；搜索与筛选按「未知不命中」处理。 */
  readonly capabilities?: {
    readonly inputModalities?: readonly string[];
    readonly thinking?: boolean;
    /** 程序自报的推理强度档名（原样显示，选中后作为 `effort` 交回程序）。 */
    readonly thinkingLevels?: readonly string[];
  };
}

/** 推理强度档名：程序给什么报什么，只收短的小写词，重复的去掉。 */
function effortNames(values: readonly unknown[]): readonly string[] {
  return [
    ...new Set(
      values.filter((one): one is string => typeof one === 'string' && EFFORT_NAME.test(one)),
    ),
  ];
}

/** 档名的文法：引擎上报与选择交回两头共用，防止把任意串当参数传给程序。 */
export const EFFORT_NAME = /^[a-z][a-z0-9_-]{0,31}$/u;

/** SDK 启动 Claude Code 时固定在最前的五个参数；清单检查请求里的那条前缀与它逐字相同。 */
export const CLAUDE_CATALOG_ARGS = Object.freeze([
  '--output-format',
  'stream-json',
  '--verbose',
  '--input-format',
  'stream-json',
]);

const CATALOG_TIMEOUT_MS = 30_000;

function rowOf(
  engine: ExternalEngine,
  model: string,
  displayName: string,
  levels: readonly SessionEnginePermission[],
  capabilities: EngineModelRow['capabilities'],
): EngineModelRow {
  return {
    ref: engineModelRef(engine.id, model),
    displayName: displayName.trim() === '' ? model : displayName,
    sourceId: engine.source.id,
    sourceTitle: engine.source.title,
    sourceKind: engine.source.kind,
    ready: true,
    permissionLevels: levels,
    ...(capabilities === undefined ? {} : { capabilities }),
  };
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

interface Launched {
  readonly child: DuplexProcess;
  diagnostics(): string;
}

async function launchCatalog(
  engine: ExternalEngine,
  supervisor: ProcessSupervisor,
  env: Readonly<Record<string, string>>,
  cwd: string,
  args: readonly string[],
  onLine: (value: unknown) => void,
  onBroken: (error: Error) => void,
): Promise<Launched> {
  const parser = new JsonLines(onLine);
  const decoder = new TextDecoder();
  let diagnostics = '';
  const child = await supervisor.launch({
    command: engine.command,
    args,
    cwd,
    env: providerEnvironment(env),
    stdout(bytes) {
      try {
        parser.push(bytes);
      } catch (error) {
        onBroken(new Error(errorText(error)));
      }
    },
    stderr(bytes) {
      diagnostics = `${diagnostics}${decoder.decode(bytes, { stream: true })}`.slice(-4096);
    },
  });
  void child.exited.then((exit) =>
    onBroken(new Error(exit.error ?? (diagnostics.trim() || '外部程序已退出。'))),
  );
  return { child, diagnostics: () => diagnostics };
}

/** Codex 模型条目 → 引擎行：隐藏的与重复的不出（一次性检查进程与常驻宿主两条来源共用）。 */
export function codexModelRows(
  engine: ExternalEngine,
  items: readonly Record<string, unknown>[],
): EngineModelRow[] {
  const rows: EngineModelRow[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const model = text(item.model) ?? text(item.id);
    if (model === undefined || item.hidden === true || seen.has(model)) {
      continue;
    }
    seen.add(model);
    const modalities = Array.isArray(item.inputModalities)
      ? item.inputModalities.filter((one): one is string => typeof one === 'string')
      : undefined;
    const efforts = item.supportedReasoningEfforts;
    // `supportedReasoningEfforts: [{ reasoningEffort, description }]`（Codex `model/list`）。
    const levels = Array.isArray(efforts)
      ? effortNames(efforts.map((one) => record(one).reasoningEffort))
      : [];
    rows.push(
      rowOf(engine, model, text(item.displayName) ?? model, engine.permissionLevels, {
        ...(modalities === undefined ? {} : { inputModalities: modalities }),
        ...(Array.isArray(efforts) ? { thinking: efforts.length > 0 } : {}),
        ...(levels.length === 0 ? {} : { thinkingLevels: levels }),
      }),
    );
  }
  return rows;
}

async function listCodex(
  engine: ExternalEngine,
  supervisor: ProcessSupervisor,
  env: Readonly<Record<string, string>>,
  cwd: string,
): Promise<EngineModelRow[]> {
  const rpc = new JsonRpc(() => undefined);
  const { child } = await launchCatalog(
    engine,
    supervisor,
    env,
    cwd,
    ['app-server'],
    (value) => rpc.receive(value),
    (error) => rpc.close(error),
  );
  rpc.child = child;
  try {
    await rpc.request('initialize', { clientInfo: { name: 'topos', version: '0.0.1' } });
    await rpc.notification('initialized');
    return codexModelRows(
      engine,
      await readCodexModels((method, params) => rpc.request(method, params)),
    );
  } finally {
    rpc.close(new Error('模型目录读取结束。'));
    await child.stop();
  }
}

function claudeRows(engine: ExternalEngine, models: unknown): EngineModelRow[] {
  const rows: EngineModelRow[] = [];
  const seen = new Set<string>();
  for (const item of Array.isArray(models) ? models.map(record) : []) {
    const model = text(item.value);
    if (model === undefined || seen.has(model)) {
      continue;
    }
    seen.add(model);
    // 「自动」档按模型收窄：SDK `ModelInfo.supportsAutoMode` 不为真即不放出（`p1-0.md` §1.3）。
    const levels = engine.permissionLevels.filter(
      (level) => level !== 'native-auto' || item.supportsAutoMode === true,
    );
    const thinking =
      typeof item.supportsEffort === 'boolean' || typeof item.supportsAdaptiveThinking === 'boolean'
        ? item.supportsEffort === true || item.supportsAdaptiveThinking === true
        : undefined;
    // SDK `ModelInfo.supportedEffortLevels`；模型不支持推理强度时不报档名。
    const efforts =
      item.supportsEffort === true && Array.isArray(item.supportedEffortLevels)
        ? effortNames(item.supportedEffortLevels)
        : [];
    rows.push(
      rowOf(
        engine,
        model,
        text(item.displayName) ?? model,
        levels,
        thinking === undefined && efforts.length === 0
          ? undefined
          : {
              ...(thinking === undefined ? {} : { thinking }),
              ...(efforts.length === 0 ? {} : { thinkingLevels: efforts }),
            },
      ),
    );
  }
  return rows;
}

const CLAUDE_REQUEST_ID = 'topos-engine-models';

async function listClaude(
  engine: ExternalEngine,
  supervisor: ProcessSupervisor,
  env: Readonly<Record<string, string>>,
  cwd: string,
): Promise<EngineModelRow[]> {
  let settle!: { resolve(value: unknown): void; reject(error: Error): void };
  const answered = new Promise<unknown>((resolve, reject) => {
    settle = { resolve, reject };
  });
  const { child } = await launchCatalog(
    engine,
    supervisor,
    env,
    cwd,
    CLAUDE_CATALOG_ARGS,
    (value) => {
      const message = record(value);
      const response = record(message.response);
      if (message.type !== 'control_response' || response.request_id !== CLAUDE_REQUEST_ID) {
        return;
      }
      if (response.subtype === 'success') {
        settle.resolve(record(response.response).models);
      } else {
        settle.reject(new Error(text(response.error) ?? '模型目录读取失败。'));
      }
    },
    (error) => settle.reject(error),
  );
  const timer = setTimeout(
    () => settle.reject(new Error('模型目录读取超时。')),
    CATALOG_TIMEOUT_MS,
  );
  try {
    await child.write(
      `${JSON.stringify({
        type: 'control_request',
        request_id: CLAUDE_REQUEST_ID,
        request: { subtype: 'initialize' },
      })}\n`,
    );
    return claudeRows(engine, await answered);
  } finally {
    clearTimeout(timer);
    await child.stop();
  }
}

/** 读一款引擎的模型目录；失败原样抛出，由 {@link createEngineModelCatalog} 分类。 */
export function listEngineModels(
  engine: ExternalEngine,
  supervisor: ProcessSupervisor,
  env: Readonly<Record<string, string>>,
  cwd: string,
): Promise<EngineModelRow[]> {
  return engine.id === 'codex'
    ? listCodex(engine, supervisor, env, cwd)
    : listClaude(engine, supervisor, env, cwd);
}

/**
 * 按引擎记住上一次列出的行（本次激活内）：
 *
 * - 平台拒绝启动（从未授权、插件升级或程序更新后授权需重做）→ **一行都不给**（用户裁决：未授权时
 *   下拉不显示该引擎模型，先在设置页授权；恢复走 P0-A 既有提示）。
 * - 其余失败（程序暂时起不来、超时）→ 给上次的行并标 `ready: false`，选中即进入 P0-A 恢复态；
 *   从没列出过就为空。
 */
export function createEngineModelCatalog(
  list: (engine: ExternalEngine) => Promise<readonly EngineModelRow[]>,
) {
  const last = new Map<string, readonly EngineModelRow[]>();
  return {
    async rows(engine: ExternalEngine): Promise<readonly EngineModelRow[]> {
      try {
        const rows = await list(engine);
        last.set(engine.id, rows);
        return rows;
      } catch (error) {
        if (processDenialOf(error) !== undefined) {
          last.delete(engine.id);
          return [];
        }
        return (last.get(engine.id) ?? []).map((row) => ({ ...row, ready: false }));
      }
    },
  };
}
