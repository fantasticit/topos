import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { runCli } from '@/cli';
import { createInProcessConnector } from '@/commands/connect';
import { bootCliKernelPlugins } from '@/commands/runtime-plugins';
import { openProcess } from '@/commands/runtime';
import { openReplSession } from '@/commands/repl-session';
import { fakeModel, makeHome, saysTurn } from '../fixtures/agent-home.js';

function plant(home: string, id: string, capabilities: readonly object[]): void {
  const root = path.join(home, 'plugins', id);
  const prefix = id.replaceAll('-', '_');
  mkdirSync(root, { recursive: true });
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: id,
      version: '1.0.0',
      toposKernel: {
        entry: 'index.mjs',
        registers: {
          tools: [`${prefix}_tool`],
          commands: [prefix],
          control: ['settings'],
          prompts: [{ id: `${prefix}.main`, order: 80, when: `plugin.${prefix}` }],
        },
      },
    }),
  );
  writeFileSync(
    path.join(root, 'prompt.md'),
    `---\nid: ${prefix}.main\norder: 80\nwhen: plugin.${prefix}\n---\n${prefix}_PROMPT\n`,
  );
  writeFileSync(
    path.join(root, 'index.mjs'),
    `export function activate(registry) {
    for (const capability of ${JSON.stringify(capabilities)}) registry.addCapability(capability);
    registry.addToolExtension(() => [{name:${JSON.stringify(`${prefix}_tool`)},description:'测试工具',inputSchema:{type:'object',properties:{}},execute:async()=>({ok:true,output:'ok'})}]);
    registry.addPromptDirectory({dir:${JSON.stringify(root)}});
    registry.addSlashCommand({name:${JSON.stringify(prefix)},summary:'测试命令',action:{kind:'send',template:'test {args}'}});
    registry.addControlMethod({name:'settings',run:()=>({available:true})});
  }`,
  );
}

it.each(['0', '1'])(
  '能力开关 %s 同时约束动态直接工具、提示词和真实REPL命令，管理面保留',
  async (enabled) => {
    const home = makeHome();
    const env = home.env({ TOPOS_FIXTURE_DIRECT: enabled });
    const model = fakeModel([saysTurn('完成')]);
    const notices: string[] = [];
    try {
      plant(home.home, 'fixture-direct', [
        { id: 'fixture-always', requires: [] },
        { id: 'fixture-gated', requires: [], envKey: 'TOPOS_FIXTURE_DIRECT' },
      ]);
      plant(home.home, 'fixture-dependent', [
        { id: 'fixture-dependent', requires: ['fixture-gated'] },
      ]);
      plant(home.home, 'fixture-legacy', []);
      expect(
        await runCli(
          ['run', '完成任务'],
          { out: () => undefined, err: () => undefined },
          {
            env,
            connect: createInProcessConnector({
              modelTransport: model,
              pluginTrust: async () => true,
              onPluginNotice: (line) => notices.push(line),
            }),
          },
        ),
      ).toBe(0);
      expect(
        notices.filter((line) => line.includes('FAILED') || line.includes('INVALID')),
        JSON.stringify(notices),
      ).toEqual([]);
      const tools = model.requests[0]?.tools?.map((tool) => tool.name) ?? [];
      const prompt = JSON.stringify(model.requests[0]?.messages ?? []);
      for (const id of ['fixture_direct', 'fixture_dependent']) {
        expect(tools.includes(`${id}_tool`)).toBe(enabled === '1');
        expect(prompt.includes(`${id}_PROMPT`)).toBe(enabled === '1');
      }
      expect(tools).toContain('fixture_legacy_tool');
      expect(prompt).toContain('fixture_legacy_PROMPT');

      const session = await openReplSession({
        env,
        modelTransport: model,
        onPluginNotice: () => undefined,
      });
      try {
        const owners = session.pluginCommands.sources.map((source) => source.pluginId);
        expect(owners.includes('fixture-direct')).toBe(enabled === '1');
        expect(owners.includes('fixture-dependent')).toBe(enabled === '1');
        expect(owners).toContain('fixture-legacy');
      } finally {
        await session.dispose();
      }
      const process = openProcess({ home: home.home, env });
      const plugins = await bootCliKernelPlugins(process, {
        env,
        isTty: false,
        onNotice: () => undefined,
      });
      try {
        const control = plugins.controlMethods.find(
          (one) => one.method === 'fixture-direct.settings',
        );
        expect(await control?.contribution.run({ process, adapters: {} }, {})).toEqual({
          available: true,
        });
      } finally {
        await plugins.dispose();
        process.dispose();
      }
    } finally {
      await home.cleanup();
    }
  },
);
