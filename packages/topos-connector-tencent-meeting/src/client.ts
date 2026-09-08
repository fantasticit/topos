import { join } from 'node:path';
import { rm } from 'node:fs/promises';
import type { McpClientSession, McpClientFactoryOptions, McpServerConfig } from '@topos/plugin-mcp';
import { installedMeeting } from './install.js';
import { runMeeting } from './process.js';
import { meetingArgs, meetingTools } from './commands.js';

export function meetingProfile(server: McpServerConfig): string {
  const value = server.transport === 'stdio' ? server.env?.TOPOS_MEETING_PROFILE : undefined;
  if (value?.source !== 'literal') {
    throw new Error('腾讯会议账号配置无效，请重新连接。');
  }
  validateProfile(value.value);
  return value.value;
}
function validateProfile(profile: string): void {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(profile)) {
    throw new Error('腾讯会议账号配置无效，请重新连接。');
  }
}
export function meetingDirectory(root: string, profile: string): string {
  validateProfile(profile);
  return join(root, 'tmeet-accounts', profile);
}
/** 不调用全局 logout：Windows 官方 CLI 的注册表凭据可能与其他使用方共享。 */
export async function clearMeetingProfile(root: string, profile: string): Promise<void> {
  await rm(meetingDirectory(root, profile), { recursive: true, force: true });
}
export async function meetingIdentity(binary: string, directory: string, signal?: AbortSignal) {
  const raw = await runMeeting(['auth', 'status'], { binary, directory, signal });
  const id = /^\s*OpenId: +([^\s]+)\s*$/mu.exec(raw)?.[1];
  if (!/^Logged in\s*$/mu.test(raw) || !id || !/^\s*RefreshToken: +valid \(/mu.test(raw)) {
    throw new Error('腾讯会议用户授权无效或已过期，请重新连接。');
  }
  return { id, name: /^\s*UserName: +([^\r\n]+)$/mu.exec(raw)?.[1]?.trim() ?? '腾讯会议用户' };
}
export async function openMeetingClient(
  root: string,
  server: McpServerConfig,
  options: McpClientFactoryOptions,
): Promise<McpClientSession> {
  const directory = meetingDirectory(root, meetingProfile(server));
  const binary = installedMeeting(root);
  const abort = new AbortController();
  const signal = AbortSignal.any([abort.signal, ...(options.signal ? [options.signal] : [])]);
  const identity = await meetingIdentity(binary, directory, signal);
  const expected = server.transport === 'stdio' ? server.env?.TOPOS_MEETING_IDENTITY : undefined;
  if (expected?.source !== 'literal' || expected.value !== identity.id) {
    throw new Error('腾讯会议账号已变化，请重新授权。');
  }
  // 登录状态是本地信息，必须用只读业务请求验证远端仍可访问。
  JSON.parse(
    await runMeeting(['meeting', 'list', '--page-size=1', '--format=json'], {
      binary,
      directory,
      signal,
    }),
  );
  return {
    protocolVersion: undefined,
    instructions: undefined,
    listTools: async () => meetingTools(),
    callTool: async (name, raw, requestedSignal) => {
      const active = AbortSignal.any([signal, ...(requestedSignal ? [requestedSignal] : [])]);
      active.throwIfAborted();
      const args = meetingArgs(name, raw);
      const current = await meetingIdentity(binary, directory, active);
      if (current.id !== identity.id) {
        throw new Error('腾讯会议账号已变化，请重新连接。');
      }
      const output = await runMeeting(args, { binary, directory, signal: active });
      return { content: [{ type: 'text', text: JSON.stringify(JSON.parse(output)) }] };
    },
    close: async () => {
      abort.abort();
    },
  };
}
