import { readFile } from 'node:fs/promises';
import { Writable } from 'node:stream';
import { createInterface } from 'node:readline/promises';

import { openWorkspaceContext, type ProcessContext, type WorkspaceContext } from '@topos/core';
import {
  cliCommandContribution,
  type PluginCliCommandContext,
  type PluginCliCommandContribution,
} from '@topos/plugin-node-api';

import { type McpArgs, type McpServerArgs, parseMcpArgs } from './cli-args.js';
import { importMcpServers } from './import.js';
import {
  readMcpConfig,
  removeMcpServer,
  setMcpServerApproval,
  setMcpServerEnabled,
  updateMcpConfig,
  upsertMcpServer,
} from './manage.js';
import { redactMcpConfig } from './redact.js';
import { stableJson } from './result.js';
import { openMcpRuntime, type McpRuntime } from './runtime.js';
import type { McpConfigDoc, McpServerConfig, McpServerDraft, SecretPatch } from './types.js';

const EXIT_CODES = { OK: 0, ERROR: 1, USAGE: 2 } as const;

export async function mcpCommand(
  command: McpArgs,
  context: PluginCliCommandContext,
): Promise<number> {
  const runtime = context.runtime;
  try {
    if (command.action === 'list') {
      context.io.out(JSON.stringify(redactMcpConfig(await readMcpConfig(runtime.docs)), null, 2));
      return EXIT_CODES.OK;
    }
    if (command.action === 'add' || command.action === 'update') {
      return await saveServer(runtime.docs, command, context);
    }
    if (command.action === 'import') {
      return await importServers(runtime.docs, command, context);
    }
    if (command.action === 'test') {
      return await testServer(runtime, command.id, context);
    }
    if (command.action === 'enable') {
      return await activateServer(runtime, command.id, context);
    }
    if (!('id' in command)) {
      throw new Error('MCP 命令未接线。');
    }
    await updateSimple(runtime.docs, command, context.userId);
    context.io.out('MCP 配置已更新。');
    return EXIT_CODES.OK;
  } catch (error) {
    context.io.err(error instanceof Error ? error.message : String(error));
    return error instanceof McpUsageError ? EXIT_CODES.USAGE : EXIT_CODES.ERROR;
  }
}

async function saveServer(
  docs: Parameters<typeof readMcpConfig>[0],
  command: Extract<McpArgs, { action: 'add' | 'update' }>,
  context: PluginCliCommandContext,
): Promise<number> {
  const current = await readMcpConfig(docs);
  const existing = current.servers.find((server) => server.id === command.server.id);
  if ((command.action === 'add') === (existing !== undefined)) {
    throw new McpUsageError(
      command.action === 'add'
        ? `服务器 ${command.server.id} 已存在；请使用 mcp update。`
        : `服务器 ${command.server.id} 不存在；请使用 mcp add。`,
    );
  }
  assertSecretOperations(command.server);
  const literals = await literalSecrets(command.server.secretSlots, context);
  const draft = draftOf(command.server, existing, literals);
  const next = await updateMcpConfig(
    docs,
    (config) => upsertMcpServer(config, draft),
    context.userId,
  );
  context.io.out(JSON.stringify(redactMcpConfig(next), null, 2));
  return EXIT_CODES.OK;
}

async function importServers(
  docs: Parameters<typeof readMcpConfig>[0],
  command: Extract<McpArgs, { action: 'import' }>,
  context: PluginCliCommandContext,
): Promise<number> {
  const text =
    command.source === '-'
      ? await (context.readStdin ?? readAllStdin)()
      : await readFile(command.source, 'utf8');
  const raw = JSON.parse(text) as unknown;
  const current = await readMcpConfig(docs);
  const imported = importMcpServers(current, raw, { replace: command.replace });
  if (imported.errors.length > 0) {
    imported.errors.forEach((error) => context.io.err(`${error.id}: ${error.message}`));
    return EXIT_CODES.USAGE;
  }
  const next = await updateMcpConfig(docs, () => imported.config, context.userId);
  context.io.out(JSON.stringify(redactMcpConfig(next), null, 2));
  return EXIT_CODES.OK;
}

async function updateSimple(
  docs: Parameters<typeof readMcpConfig>[0],
  command: Extract<McpArgs, { id: string }>,
  userId: string,
): Promise<void> {
  await updateMcpConfig(
    docs,
    (config) => {
      assertServer(config, command.id);
      if (command.action === 'remove') {
        return removeMcpServer(config, command.id);
      }
      if (command.action === 'disable') {
        return setMcpServerEnabled(config, command.id, false);
      }
      const approval = command.action === 'trust' ? 'trusted' : 'ask';
      return setMcpServerApproval(config, command.id, approval);
    },
    userId,
  );
}

async function testServer(
  runtime: ProcessContext,
  id: string,
  context: PluginCliCommandContext,
): Promise<number> {
  const opened = await openServerTest(runtime, id, context);
  try {
    context.io.out(
      JSON.stringify({ servers: opened.mcp.servers, diagnostics: opened.mcp.diagnostics }, null, 2),
    );
    return opened.mcp.servers.length === 1 ? EXIT_CODES.OK : EXIT_CODES.ERROR;
  } finally {
    await opened.mcp.close();
    opened.workspace.dispose();
  }
}

async function activateServer(
  runtime: ProcessContext,
  id: string,
  context: PluginCliCommandContext,
): Promise<number> {
  const opened = await openServerTest(runtime, id, context);
  try {
    context.io.out(
      JSON.stringify({ servers: opened.mcp.servers, diagnostics: opened.mcp.diagnostics }, null, 2),
    );
    if (opened.mcp.servers.length !== 1) {
      return EXIT_CODES.ERROR;
    }
    await updateMcpConfig(
      runtime.docs,
      (current) => {
        const latest = assertServer(current, id);
        if (stableJson(latest) !== stableJson(opened.server)) {
          throw new Error(
            '连接测试期间服务配置已发生变化。为避免启用未经验证的配置，本次启用已取消；请重新测试。',
          );
        }
        return setMcpServerEnabled(current, id, true);
      },
      context.userId,
    );
    return EXIT_CODES.OK;
  } finally {
    await opened.mcp.close();
    opened.workspace.dispose();
  }
}

async function openServerTest(
  runtime: ProcessContext,
  id: string,
  context: PluginCliCommandContext,
): Promise<{ mcp: McpRuntime; server: McpServerConfig; workspace: WorkspaceContext }> {
  const workspace = await openWorkspaceContext(runtime, {
    userId: context.userId,
    workspaceId: context.workspaceId,
    createIfMissing: true,
  });
  try {
    const server = assertServer(await readMcpConfig(runtime.docs), id);
    // 连接测试要把服务器的全部工具连说明一起列出来，因此固定按 eager 打开。
    const mcp = await openMcpRuntime(
      { version: 1, servers: [{ ...server, enabled: true, toolLoading: 'eager' }] },
      { workspaceRoot: workspace.scope.root, environment: context.env },
    );
    return { mcp, server, workspace };
  } catch (error) {
    workspace.dispose();
    throw error;
  }
}

function draftOf(
  spec: McpServerArgs,
  existing: McpServerConfig | undefined,
  literals: Readonly<Record<string, string>>,
): McpServerDraft {
  const connectTimeoutMs = spec.connectTimeoutMs ?? existing?.connectTimeoutMs;
  const callTimeoutMs = spec.callTimeoutMs ?? existing?.callTimeoutMs;
  const toolLoading = spec.toolLoading ?? existing?.toolLoading;
  const common = {
    id: spec.id,
    name: spec.name ?? existing?.name ?? spec.id,
    toolApproval: existing?.toolApproval ?? ('ask' as const),
    ...(toolLoading === undefined ? {} : { toolLoading }),
    ...(connectTimeoutMs === undefined ? {} : { connectTimeoutMs }),
    ...(callTimeoutMs === undefined ? {} : { callTimeoutMs }),
  };
  const transport =
    spec.command === undefined && spec.url === undefined ? existing?.transport : undefined;
  if (spec.command !== undefined || transport === 'stdio') {
    return stdioDraftOf(spec, existing, literals, common);
  }
  return httpDraftOf(spec, existing, literals, common);
}

function stdioDraftOf(
  spec: McpServerArgs,
  existing: McpServerConfig | undefined,
  literals: Readonly<Record<string, string>>,
  common: Pick<
    McpServerDraft,
    'id' | 'name' | 'toolApproval' | 'toolLoading' | 'connectTimeoutMs' | 'callTimeoutMs'
  >,
): McpServerDraft {
  const previous = existing?.transport === 'stdio' ? existing : undefined;
  const args = spec.args.length > 0 ? spec.args : previous?.args;
  const cwd = spec.cwd ?? previous?.cwd;
  return {
    ...common,
    transport: 'stdio',
    command: spec.command ?? previous?.command ?? fail('切换到 stdio 时必须提供 --command。'),
    ...(args === undefined ? {} : { args }),
    ...(cwd === undefined ? {} : { cwd }),
    ...patchMap('env', spec.envRefs, literals, spec.deleteSecretSlots, 'env:'),
  };
}

function httpDraftOf(
  spec: McpServerArgs,
  existing: McpServerConfig | undefined,
  literals: Readonly<Record<string, string>>,
  common: Pick<
    McpServerDraft,
    'id' | 'name' | 'toolApproval' | 'toolLoading' | 'connectTimeoutMs' | 'callTimeoutMs'
  >,
): McpServerDraft {
  const previous = existing?.transport === 'streamable-http' ? existing : undefined;
  const allowInsecureHttp = spec.allowInsecureHttp ?? previous?.allowInsecureHttp;
  return {
    ...common,
    transport: 'streamable-http',
    url: spec.url ?? previous?.url ?? fail('切换到 HTTP 时必须提供 --url。'),
    ...bearerPatch(spec, literals),
    ...patchMap('headers', spec.headerRefs, literals, spec.deleteSecretSlots, 'header:'),
    ...(allowInsecureHttp === undefined ? {} : { allowInsecureHttp }),
  };
}

function patchMap(
  key: 'env' | 'headers',
  refs: Readonly<Record<string, string>>,
  literals: Readonly<Record<string, string>>,
  deletions: readonly string[],
  prefix: string,
): { readonly [name: string]: Readonly<Record<string, SecretPatch>> | undefined } {
  const patches: Record<string, SecretPatch> = Object.fromEntries(
    deletions
      .filter((slot) => slot.startsWith(prefix))
      .map((slot) => [slot.slice(prefix.length), { operation: 'delete' } as const]),
  );
  Object.assign(
    patches,
    Object.fromEntries(
      Object.entries(refs).map(([name, env]) => [
        name,
        { operation: 'replace', value: { source: 'env', name: env } },
      ]),
    ),
  );
  for (const [slot, value] of Object.entries(literals)) {
    if (slot.startsWith(prefix)) {
      patches[slot.slice(prefix.length)] = {
        operation: 'replace',
        value: { source: 'literal', value },
      };
    }
  }
  return Object.keys(patches).length === 0 ? {} : { [key]: patches };
}

function bearerPatch(spec: McpServerArgs, literals: Readonly<Record<string, string>>) {
  if (spec.deleteSecretSlots.includes('bearer')) {
    return { bearer: { operation: 'delete' } as SecretPatch };
  }
  if (spec.bearerEnv !== undefined) {
    return {
      bearer: {
        operation: 'replace',
        value: { source: 'env', name: spec.bearerEnv },
      } as SecretPatch,
    };
  }
  return literals.bearer === undefined
    ? {}
    : {
        bearer: {
          operation: 'replace',
          value: { source: 'literal', value: literals.bearer },
        } as SecretPatch,
      };
}

async function literalSecrets(
  slots: readonly string[],
  context: PluginCliCommandContext,
): Promise<Readonly<Record<string, string>>> {
  slots.forEach(assertSecretSlot);
  if (slots.length === 0) {
    return {};
  }
  if (context.isTty === true) {
    const read = context.readSecret ?? readMaskedSecret;
    const values: Record<string, string> = {};
    for (const slot of slots) {
      values[slot] = await read(slot);
    }
    return values;
  }
  const lines = (await (context.readStdin ?? readAllStdin)()).split(/\r?\n/);
  if (lines.length < slots.length) {
    throw new McpUsageError('标准输入提供的秘密行数少于 --secret 数量。');
  }
  return Object.fromEntries(slots.map((slot, index) => [slot, lines[index] ?? '']));
}

function assertSecretSlot(slot: string): void {
  if (slot !== 'bearer' && !/^(env|header):[^:]+$/.test(slot)) {
    throw new McpUsageError('--secret 只接受 bearer、env:NAME 或 header:NAME。');
  }
}

function assertSecretOperations(spec: McpServerArgs): void {
  spec.deleteSecretSlots.forEach(assertSecretSlot);
  const replacements = new Set([
    ...spec.secretSlots,
    ...Object.keys(spec.envRefs).map((name) => `env:${name}`),
    ...Object.keys(spec.headerRefs).map((name) => `header:${name}`),
    ...(spec.bearerEnv === undefined ? [] : ['bearer']),
  ]);
  const conflicts = spec.deleteSecretSlots.filter((slot) => replacements.has(slot));
  if (conflicts.length > 0) {
    throw new McpUsageError(`同一秘密字段不能同时替换和删除：${conflicts.join('、')}。`);
  }
}

function assertServer(config: McpConfigDoc, id: string): McpServerConfig {
  const server = config.servers.find((item) => item.id === id);
  return server ?? fail(`没有 id 为 ${id} 的 MCP 服务器。`);
}

function fail(message: string): never {
  throw new McpUsageError(message);
}

class McpUsageError extends Error {}

async function readAllStdin(): Promise<string> {
  let text = '';
  for await (const chunk of process.stdin) {
    text += String(chunk);
  }
  return text;
}

async function readMaskedSecret(label: string): Promise<string> {
  process.stdout.write(`${label}：`);
  const hidden = new Writable({
    write(_chunk, _encoding, done) {
      done();
    },
  });
  const prompt = createInterface({ input: process.stdin, output: hidden, terminal: true });
  try {
    return await prompt.question('');
  } finally {
    prompt.close();
    process.stdout.write('\n');
  }
}

async function executeMcpCommand(context: PluginCliCommandContext): Promise<number> {
  const parsed = parseMcpArgs(context.argv);
  if (parsed.kind === 'usage-error') {
    context.io.err(parsed.message);
    return EXIT_CODES.USAGE;
  }
  return mcpCommand(parsed, context);
}

/** MCP 命令语法、配置与连接测试均由插件自己拥有。 */
export const mcpCliCommand: PluginCliCommandContribution = cliCommandContribution({
  execute: executeMcpCommand,
});
