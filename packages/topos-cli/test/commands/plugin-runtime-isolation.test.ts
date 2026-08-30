import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runCli } from '@/cli';
import { createInProcessConnector } from '@/commands/connect';
import { fakeModel, makeHome, saysTurn } from '../fixtures/agent-home.js';

describe('CLI 真实插件作用域失败隔离', () => {
  it('初始化失败摘除故障owner和传递依赖，当前运行不消费启动时的旧贡献快照', async () => {
    const home = makeHome();
    const notices: string[] = [];
    const model = fakeModel([saysTurn('完成')]);
    try {
      for (const [id, requires] of [
        ['fixture-broken', []],
        ['fixture-dependent', ['fixture-broken']],
      ] as const) {
        const root = path.join(home.home, 'plugins', id);
        mkdirSync(root, { recursive: true });
        writeFileSync(
          path.join(root, 'package.json'),
          JSON.stringify({
            name: id,
            version: '1.0.0',
            toposKernel: {
              entry: 'index.mjs',
              registers: {
                prompts: [
                  {
                    id: `${id.replaceAll('-', '_')}.isolation`,
                    order: 80,
                    when: `plugin.${id.replaceAll('-', '_')}`,
                  },
                ],
                capabilities: [id],
                runtime: [`${id}.runtime`],
                services: [`${id}.service`],
              },
            },
          }),
        );
        writeFileSync(
          path.join(root, 'isolation.md'),
          `---\nid: ${id.replaceAll('-', '_')}.isolation\norder: 80\nwhen: plugin.${id.replaceAll('-', '_')}\n---\nFAILED_PLUGIN_PROMPT_MARKER\n`,
        );
        writeFileSync(
          path.join(root, 'index.mjs'),
          `export function activate(registry) { registry.addPromptDirectory({dir:${JSON.stringify(root)}}); registry.addCapability({id:${JSON.stringify(id)}, requires:${JSON.stringify(requires)}}); registry.addScopedService({key:${JSON.stringify(`${id}.service`)},scope:'run',create(){throw new Error('scope-broken')}}); registry.addRuntimeContext({id:${JSON.stringify(`${id}.runtime`)},contribute(){throw new Error('stale-contribution-ran')}}); }`,
        );
      }
      const code = await runCli(
        ['run', '完成任务'],
        { out: () => undefined, err: (line) => notices.push(line) },
        {
          env: home.env(),
          connect: createInProcessConnector({
            modelTransport: model,
            pluginTrust: async () => true,
            onPluginNotice: (line) => notices.push(line),
          }),
        },
      );
      expect(code).toBe(0);
      expect(model.requests).toHaveLength(1);
      expect(JSON.stringify(model.requests)).not.toContain('FAILED_PLUGIN_PROMPT_MARKER');
      expect(
        notices.filter((line) => line.includes('PLUGIN_SCOPE_FAILED')),
        JSON.stringify(notices),
      ).toHaveLength(2);
      expect(notices.some((line) => line.includes('stale-contribution-ran'))).toBe(false);
    } finally {
      await home.cleanup();
    }
  });
});
