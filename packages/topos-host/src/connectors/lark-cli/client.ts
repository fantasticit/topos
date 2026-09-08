import { join } from 'node:path';
import type { McpClientSession, McpClientFactoryOptions, McpServerConfig } from '@topos/plugin-mcp';
import { authorizedMethods, businessArgs, type LarkMethod } from './commands.js';
import { installedLark } from './install.js';
import { runLark } from './process.js';

export function larkProfile(server: McpServerConfig): string {
  const profile = server.transport === 'stdio' ? server.env?.TOPOS_LARK_PROFILE : undefined;
  if (profile?.source !== 'literal' || !/^[a-f0-9-]{36}$/u.test(profile.value)) {
    throw new Error('飞书账号配置无效，请重新连接。');
  }
  return profile.value;
}
export function larkDirectory(root: string, profile: string): string {
  if (!/^[a-f0-9-]{36}$/u.test(profile)) {
    throw new Error('飞书账号配置无效。');
  }
  return join(root, 'lark-accounts', profile);
}
export async function larkIdentity(binary: string, directory: string, signal?: AbortSignal) {
  const raw = JSON.parse(
    await runLark(['auth', 'status', '--verify', '--json'], { binary, directory, signal }),
  );
  const user = raw.identities?.user;
  if (
    raw.identity !== 'user' ||
    user?.available !== true ||
    user.verified !== true ||
    typeof user.openId !== 'string' ||
    typeof raw.appId !== 'string'
  ) {
    throw new Error('飞书用户授权未通过验证，请重新授权。');
  }
  return {
    id: `${raw.appId}/${user.openId}`,
    name: typeof user.userName === 'string' ? user.userName : '飞书用户',
    scopes: typeof user.scope === 'string' ? user.scope.split(/\s+/u) : [],
  };
}
export async function openLarkClient(
  root: string,
  server: McpServerConfig,
  options: McpClientFactoryOptions,
): Promise<McpClientSession> {
  const profile = larkProfile(server);
  const directory = larkDirectory(root, profile);
  const binary = installedLark(root);
  const abort = new AbortController();
  const signal = AbortSignal.any([abort.signal, ...(options.signal ? [options.signal] : [])]);
  const identity = await larkIdentity(binary, directory, signal);
  const expected = server.transport === 'stdio' ? server.env?.TOPOS_LARK_IDENTITY : undefined;
  if (expected?.source !== 'literal' || expected.value !== identity.id) {
    throw new Error('飞书账号已变化，请从连接器页面重新授权。');
  }
  const catalog: LarkMethod[] = JSON.parse(
    await runLark(['schema'], { binary, directory, signal }),
  );
  const methods = authorizedMethods(catalog, identity.scopes);
  if (!methods.length) {
    throw new Error('当前飞书账号没有可用业务权限，请重新授权。');
  }
  return {
    protocolVersion: undefined,
    instructions:
      '先用 search 查找飞书业务方法和参数，再用 execute 调用。仅使用已发现的参数；管理与认证操作在连接器页面完成。',
    listTools: async () => [
      {
        name: 'search',
        description:
          '查找当前飞书用户已授权的业务方法，返回方法名称、说明和输入 JSON Schema。可搜索文档、表格、日程、消息等；关键词留空按页浏览。',
        inputSchema: {
          type: 'object',
          properties: { query: { type: 'string' }, offset: { type: 'integer', minimum: 0 } },
        },
        annotations: { readOnlyHint: true },
      },
      {
        name: 'execute',
        description:
          '执行 search 返回的飞书业务方法。method 必须为完整方法名；input 按返回的 schema 填写 params、data。外部写入超时后先核实结果，不自动重试。',
        inputSchema: {
          type: 'object',
          properties: { method: { type: 'string' }, input: { type: 'object' } },
          required: ['method', 'input'],
        },
        annotations: { readOnlyHint: false, destructiveHint: true },
      },
    ],
    callTool: async (name, raw, requestedSignal) => {
      const active = AbortSignal.any([signal, ...(requestedSignal ? [requestedSignal] : [])]);
      active.throwIfAborted();
      const input = record(raw);
      if (name === 'search') {
        const query =
          typeof input.query === 'string' ? input.query.toLowerCase().slice(0, 200) : '';
        const offset =
          Number.isSafeInteger(input.offset) && Number(input.offset) >= 0
            ? Number(input.offset)
            : 0;
        const matches = methods.filter((method) =>
          `${method.name} ${method.description}`.toLowerCase().includes(query),
        );
        return result({
          total: matches.length,
          methods: matches.slice(offset, offset + 5),
          nextOffset: offset + 5 < matches.length ? offset + 5 : null,
        });
      }
      const method = methods.find((one) => one.name === input.method);
      if (name !== 'execute' || !method) {
        throw new Error('未找到已授权的飞书业务方法，请先搜索。');
      }
      const current = await larkIdentity(binary, directory, active);
      if (current.id !== identity.id || !authorizedMethods([method], current.scopes).length) {
        throw new Error('飞书身份或权限已变化，请重新连接。');
      }
      const output = await runLark(businessArgs(method, record(input.input)), {
        binary,
        directory,
        signal: active,
      });
      return result(JSON.parse(output));
    },
    close: async () => {
      abort.abort();
    },
  };
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('飞书工具参数必须为 JSON 对象。');
  }
  return value as Record<string, unknown>;
}
function result(value: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value) }] };
}
