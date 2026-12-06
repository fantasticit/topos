import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { runLocalClient } from '@topos/model-catalog';
import { dispatchControl } from '@/control.js';
import { createPluginAgentAccess } from '@/plugin-agent-access.js';
import { readModelDoc } from '@/model-doc.js';
import { readSessionLog } from '@/session-logs.js';
import { openWorkspace, withHost } from '@/../test/support.js';

const localChannel = {
  displayName: '本机 Claude Code',
  providerId: 'claude-code',
  protocol: 'local-client',
  baseUrl: '',
  auth: 'none',
};

function profile(model: string) {
  return {
    displayName: model,
    remoteModelId: model,
    purpose: 'chat',
    inputModalities: ['text'],
    outputModalities: ['text'],
    defaults: {},
  };
}

describe('本机模型的桌面宿主接线', () => {
  it('本机客户端清单带上登录探测：读宿主环境指向的配置', async () => {
    await withHost(async (host, home) => {
      const configDir = join(home, 'client-config');
      Object.assign(host.env, { PATH: '', HOME: home, CLAUDE_CONFIG_DIR: configDir });
      const call = async () =>
        (
          (await dispatchControl(host, {
            jsonrpc: '2.0',
            id: 1,
            method: 'model.catalog.local-providers',
            params: {},
          })) as { result: { id: string; signedIn?: boolean; installed: boolean }[] }
        ).result.find((one) => one.id === localChannel.providerId);
      const before = await call();
      expect(before).toMatchObject({ installed: expect.any(Boolean) });
      expect(before?.signedIn).not.toBe(true);
      await mkdir(configDir, { recursive: true });
      await writeFile(
        join(configDir, 'settings.json'),
        JSON.stringify({ env: { ANTHROPIC_API_KEY: 'static' } }),
      );
      expect(await call()).toMatchObject({ signedIn: true });
    });
  });

  it('原子添加渠道和模型，按会话选择调用子进程并回放前文', async () => {
    const env = { PATH: '', CLAUDE_CONFIG_DIR: '' };
    await withHost(
      async (host) => {
        const call = (method: string, params: object) =>
          dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
        const catalog = await call('model.catalog.probe', localChannel);
        expect(catalog).toMatchObject({ result: { entries: [{ id: 'sonnet' }, { id: 'opus' }] } });
        expect((await readModelDoc(host.process.docs)).channels).toEqual([]);
        const rejected = await call('model.profile.create-many', {
          localChannel,
          profiles: [{ ...profile('sonnet'), outputModalities: ['image'] }],
          defaultProfileIndex: 0,
        });
        expect(rejected).toHaveProperty('error');
        expect((await readModelDoc(host.process.docs)).channels).toEqual([]);
        const created = await call('model.profile.create-many', {
          localChannel,
          profiles: [profile('sonnet'), profile('opus')],
          defaultProfileIndex: 0,
        });
        const { ids } = (created as { result: { ids: string[] } }).result;
        await openWorkspace(host);
        await host.createSession('local-chat', 'w1');
        await expect(
          createPluginAgentAccess(host).submit({
            sessionId: 'local-chat',
            text: '后台输入',
            sandboxMode: 'read-only',
          }),
        ).rejects.toMatchObject({ code: 'MODEL_INCOMPATIBLE' });
        for (const [index, message] of ['首次输入', '再次输入'].entries()) {
          await host.submit('local-chat', message, 'read-only', ids[index]);
          await expect.poll(() => host.sessions.get('local-chat')?.phase).toBe('idle');
        }
        const events = (await readSessionLog(host, 'w1', 'local-chat')).map((entry) => entry.value);
        const replies = events.filter((event) => event.type === 'assistant.message');
        expect(replies.map((event) => event.text)).toEqual([
          'sonnet:首次输入',
          'opus:首次输入|再次输入',
        ]);
        expect((await readModelDoc(host.process.docs)).currentId).toBe(ids[0]);

        const controller = new AbortController();
        const iterator = runLocalClient('claude-code', env)(
          [],
          `${JSON.stringify({ type: 'wait' })}\n`,
          controller.signal,
          () => undefined,
        )[Symbol.asyncIterator]();
        const started = await iterator.next();
        const pid = started.value.pid as number;
        const pending = iterator.next();
        controller.abort();
        await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
        expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
      },
      {
        env,
        seed: async (home) => {
          env.PATH = join(home, 'bin');
          await mkdir(env.PATH);
          env.CLAUDE_CONFIG_DIR = join(home, 'claude-config');
          await mkdir(env.CLAUDE_CONFIG_DIR);
          await writeFile(
            join(env.CLAUDE_CONFIG_DIR, 'settings.json'),
            JSON.stringify({
              apiKeyHelper: 'fixture-helper',
              hooks: { SessionStart: [] },
              env: { UNRELATED_SETTING: 'fixture' },
            }),
          );
          const executable = join(env.PATH, 'claude');
          await writeFile(
            executable,
            `#!${process.execPath}
const { readFileSync } = require('node:fs');
const { deepStrictEqual } = require('node:assert');
const readline = require('node:readline');
const settingsIndex = process.argv.indexOf('--settings');
deepStrictEqual(JSON.parse(readFileSync(process.argv[settingsIndex + 1], 'utf8')), {
  apiKeyHelper: 'fixture-helper',
});
const lines = readline.createInterface({ input: process.stdin });
lines.on('line', (raw) => {
  const frame = JSON.parse(raw);
  if (frame.type === 'wait') {
    console.log(JSON.stringify({ pid: process.pid }));
  } else if (frame.type === 'control_request') {
    console.log(JSON.stringify({ type: 'control_response', response: {
      request_id: frame.request_id, response: { models: [{ value: 'sonnet' }, { value: 'opus' }] },
    } }));
  } else {
    const model = process.argv[process.argv.indexOf('--model') + 1];
    const messages = JSON.parse(frame.message.content);
    const input = messages.filter((message) => message.role === 'user' && ['首次输入', '再次输入'].includes(message.text)).map((message) => message.text);
    console.log(JSON.stringify({ type: 'result', subtype: 'success', result: model + ':' + input.join('|'),
      usage: { input_tokens: 2, output_tokens: 1 } }));
  }
});
`,
          );
          await chmod(executable, 0o700);
        },
      },
    );
  }, 15_000);
});
