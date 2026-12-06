/**
 * **P1-e 列模型并按来源配引擎。** Codex 走 app-server `model/list`（分页，重复游标即停），Claude Code
 * 走 stream-json 初始化的模型目录。进程只走检查请求（主目录、不尾随）；回放用例把真实录制里的
 * 响应结构（脱敏字符串还原成等长占位）喂回解析器。
 */
import { describe, expect, it } from 'vitest';

import { EXTERNAL_ENGINES, externalEngineOf, type ExternalEngine } from '@/engine/engines.js';
import { createEngineModelCatalog, listEngineModels } from '@/engine/engine-models.js';
import type { ProcessLaunch } from '@/ports.js';
import { CLAUDE_MODELS, CODEX_MODEL_LIST } from '@test/engine/recorded-fixtures.js';
import { fakeProcess, output } from '@test/fake-process.js';

const codex = externalEngineOf('codex') as ExternalEngine;
const claude = externalEngineOf('claude-cli') as ExternalEngine;

/** 脱敏占位 → 等长且彼此不同的字符串，结构原样保留。 */
function unredact(value: unknown, counter = { next: 0 }): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => unredact(item, counter));
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (record.redacted === true && typeof record.length === 'number') {
      counter.next += 1;
      return `${'x'.repeat(Math.max(1, record.length))}${String(counter.next)}`;
    }
    return Object.fromEntries(
      Object.entries(record).map(([key, item]) => [key, unredact(item, counter)]),
    );
  }
  return value;
}

function codexServer(pages: (cursor: unknown) => Record<string, unknown>) {
  const listed: unknown[] = [];
  const supervisor = fakeProcess((launch, text) => {
    const request = JSON.parse(text);
    if (request.method === 'initialize') {
      output(launch, { id: request.id, result: {} });
    }
    if (request.method === 'model/list') {
      listed.push(request.params?.cursor ?? null);
      output(launch, { id: request.id, result: pages(request.params?.cursor) });
    }
  });
  return { supervisor, listed };
}

function claudeServer(models: unknown) {
  const supervisor = fakeProcess((launch, text) => {
    const message = JSON.parse(text);
    if (message.type === 'control_request' && message.request?.subtype === 'initialize') {
      output(launch, {
        type: 'control_response',
        response: { subtype: 'success', request_id: message.request_id, response: { models } },
      });
    }
  });
  return supervisor;
}

const model = (id: string, hidden = false) => ({
  id,
  model: id,
  displayName: id.toUpperCase(),
  description: '',
  hidden,
  isDefault: false,
  defaultReasoningEffort: 'medium',
  supportedReasoningEfforts: [{ reasoningEffort: 'medium', description: '' }],
  inputModalities: ['text', 'image'],
});

describe('Codex：model/list', () => {
  it('按游标翻页，重复游标即停；隐藏行不列；行归 OpenAI 来源', async () => {
    const { supervisor, listed } = codexServer((cursor) =>
      cursor === undefined
        ? { data: [model('a'), model('hidden', true)], nextCursor: 'p2' }
        : { data: [model('b')], nextCursor: 'p2' },
    );
    const rows = await listEngineModels(codex, supervisor, {}, '/home');
    expect(listed).toEqual([null, 'p2']);
    expect(rows.map((row) => row.ref)).toEqual(['codex:a', 'codex:b']);
    expect(rows[0]).toMatchObject({
      displayName: 'A',
      sourceId: 'openai',
      sourceKind: 'openai',
      ready: true,
      permissionLevels: codex.permissionLevels,
      capabilities: {
        inputModalities: ['text', 'image'],
        thinking: true,
        // 程序自报的推理强度档名原样上报（U12）。
        thinkingLevels: ['medium'],
      },
    });
    const launch = supervisor.launches[0] as ProcessLaunch;
    expect(launch.args).toEqual(['app-server']);
    expect(launch.cwd).toBe('/home');
  });

  it('回放录制：真实 model/list 响应解析出同样多的可见行', async () => {
    const result = unredact(CODEX_MODEL_LIST) as Record<string, unknown>;
    const { supervisor, listed } = codexServer(() => result);
    const rows = await listEngineModels(codex, supervisor, {}, '/home');
    const visible = CODEX_MODEL_LIST.data.filter((one) => !one.hidden).length;
    expect(visible).toBeGreaterThan(0);
    // 录制里 `nextCursor: null`：一页即止。
    expect(listed).toHaveLength(1);
    expect(rows).toHaveLength(visible);
    expect(new Set(rows.map((row) => row.ref)).size).toBe(rows.length);
    expect(rows.every((row) => row.capabilities?.thinking === true)).toBe(true);
  });
});

describe('Claude Code：初始化模型目录', () => {
  it('只用检查前缀启动（不尾随），发初始化请求，按 supportsAutoMode 收窄「自动」', async () => {
    const supervisor = claudeServer([
      { value: 'default', displayName: '默认', description: '', supportsAutoMode: true },
      { value: 'haiku', displayName: 'Haiku', description: '', supportsAutoMode: false },
    ]);
    const rows = await listEngineModels(claude, supervisor, {}, '/home');
    expect(supervisor.launches[0]?.args).toEqual([
      '--output-format',
      'stream-json',
      '--verbose',
      '--input-format',
      'stream-json',
    ]);
    expect(rows.map((row) => [row.ref, row.permissionLevels])).toEqual([
      ['claude-cli:default', ['ask-outside', 'native-auto', 'full']],
      ['claude-cli:haiku', ['ask-outside', 'full']],
    ]);
    expect(rows[0]).toMatchObject({ sourceId: 'anthropic', sourceKind: 'anthropic', ready: true });
    expect(supervisor.stops).toBeGreaterThan(0);
  });

  it('支持推理强度的模型上报 SDK 给的档名；不支持的不报，非法档名丢掉', async () => {
    const supervisor = claudeServer([
      {
        value: 'opus',
        displayName: 'Opus',
        description: '',
        supportsEffort: true,
        supportedEffortLevels: ['low', 'high', 'xhigh', 'max', 'NOT VALID', 'low'],
      },
      {
        value: 'haiku',
        displayName: 'Haiku',
        description: '',
        supportsEffort: false,
        supportedEffortLevels: ['low'],
      },
    ]);
    const rows = await listEngineModels(claude, supervisor, {}, '/home');
    expect(rows[0]?.capabilities).toEqual({
      thinking: true,
      thinkingLevels: ['low', 'high', 'xhigh', 'max'],
    });
    expect(rows[1]?.capabilities).toEqual({ thinking: false });
  });

  it('回放录制：真实初始化里的模型目录逐行列出', async () => {
    const rows = await listEngineModels(claude, claudeServer(unredact(CLAUDE_MODELS)), {}, '/home');
    expect(CLAUDE_MODELS.length).toBeGreaterThan(0);
    expect(rows).toHaveLength(CLAUDE_MODELS.length);
    expect(rows.every((row) => row.ref.startsWith('claude-cli:'))).toBe(true);
  });

  it('同名模型在两款引擎下的引用不冲突', () => {
    const refs = EXTERNAL_ENGINES.map((engine) => `${engine.id}:same`);
    expect(new Set(refs).size).toBe(refs.length);
  });
});

describe('列表缓存与失败', () => {
  it('未授权：一行都不给（先在设置页授权）；不回落到缓存', async () => {
    const state: { fail?: Error } = {};
    const catalog = createEngineModelCatalog(async () => {
      if (state.fail !== undefined) {
        throw state.fail;
      }
      return [{ ref: 'codex:a' } as never];
    });
    await expect(catalog.rows(codex)).resolves.toHaveLength(1);
    // 平台拒绝码（插件升级或程序更新后授权需重做）：走 P0-A 既有恢复，下拉里不显示。
    state.fail = Object.assign(new Error('denied'), { code: 'grant-missing-or-revoked' });
    await expect(catalog.rows(codex)).resolves.toEqual([]);
  });

  it('已授权但暂不可用：给上次的行并标为不可执行；从没列出过时为空', async () => {
    let fail = true;
    const catalog = createEngineModelCatalog(async () => {
      if (fail) {
        throw Object.assign(new Error('spawn codex ENOENT'), { code: 'ENOENT' });
      }
      return [{ ref: 'codex:a', ready: true } as never];
    });
    await expect(catalog.rows(codex)).resolves.toEqual([]);
    fail = false;
    await catalog.rows(codex);
    fail = true;
    await expect(catalog.rows(codex)).resolves.toEqual([{ ref: 'codex:a', ready: false }]);
    await expect(catalog.rows(claude)).resolves.toEqual([]);
  });
});
