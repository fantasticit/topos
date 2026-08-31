import { createKernelPluginRegistry } from '@topos/core';
import { describe, expect, it } from 'vitest';
import { builtinPluginCliContributions, pluginCliUsage } from '@/commands/plugin-cli.js';
import { pluginEnvironmentHelp } from '@/commands/plugin-cli-help.js';
import { runCli } from '@/cli.js';

describe('插件帮助协议', () => {
  it('真实官方目录经 --help 接线，所有结构化命令、选项与配置注释均可见', async () => {
    const { commands, capabilities } = await builtinPluginCliContributions();
    const output: string[] = [];
    expect(
      await runCli(
        ['--help'],
        { out: (line) => output.push(line), err: () => undefined },
        {
          pluginCliCommands: commands,
          pluginCliCapabilities: capabilities,
        },
      ),
    ).toBe(0);
    const help = output.join('\n');
    for (const { command } of commands) {
      expect(help).toContain(`topos ${command.name}`);
      for (const row of command.help ?? []) {
        if (row.kind === 'command') {
          expect(help).toContain(`topos ${command.name}${row.args === '' ? '' : ` ${row.args}`}`);
        } else if (row.kind === 'option') {
          expect(help).toContain(row.syntax);
        } else {
          expect(help).toContain(row.text);
        }
      }
    }
    for (const { contribution } of capabilities) {
      for (const item of contribution.environment ?? []) {
        expect(help).toContain(item.key);
        for (const note of item.notes ?? []) {
          expect(help).toContain(note);
        }
      }
    }
  });

  it('结构化用法替代重复摘要，命令和选项共用描述列，提示从属于命令', () => {
    const registry = createKernelPluginRegistry();
    const summary = 'fixture-summary';
    const details = ['first-description', 'second-description', 'option-description'];
    registry.forPlugin('fixture.help').addCliCommand({
      name: 'probe',
      summary,
      help: [
        { kind: 'command', args: 'list', description: details[0]! },
        { kind: 'command', args: 'show <标识>', description: details[1]! },
        { kind: 'option', syntax: '--verbose', description: details[2]! },
        { kind: 'note', text: 'fixture-note' },
      ],
      usage: ['ignored-legacy'],
      run: () => 0,
    });
    const output = pluginCliUsage(registry.cliCommands);
    expect(output).not.toContain(summary);
    expect(output).not.toContain('ignored-legacy');
    const lines = output.split('\n');
    expect(
      new Set(
        details.map((detail) => {
          const line = lines.find((candidate) => candidate.includes(detail))!;
          // fixture 中只有“标识”两个宽字符，独立计算真实终端列，不复用被测实现。
          return line.indexOf(detail) + (line.includes('<标识>') ? 2 : 0);
        }),
      ).size,
    ).toBe(1);
    expect(lines.find((line) => line.includes('fixture-note'))?.search(/\S/)).toBe(4);
    registry.dispose();
  });

  it('依赖关闭的后果沿真实依赖图计算，布尔开关与配置参数分开', () => {
    const registry = createKernelPluginRegistry();
    registry
      .forPlugin('fixture.base')
      .addCapability({ id: 'base', label: 'base-label', envKey: 'TOPOS_BASE', requires: [] });
    registry.forPlugin('fixture.child').addCapability({
      id: 'child',
      label: 'child-label',
      requires: ['base'],
      environment: [
        { key: 'TOPOS_TARGET', description: 'target-description', notes: ['target-note'] },
      ],
    });
    registry
      .forPlugin('fixture.leaf')
      .addCapability({ id: 'leaf', label: 'leaf-label', requires: ['child'] });
    registry.forPlugin('fixture.free').addCapability({ id: 'free', requires: [] });
    expect(pluginEnvironmentHelp(registry.capabilities)).toEqual({
      switches: [
        {
          key: 'TOPOS_BASE',
          label: 'base-label',
          disabledDependents: ['child-label', 'leaf-label'],
        },
      ],
      settings: [
        { key: 'TOPOS_TARGET', description: 'target-description', notes: ['target-note'] },
      ],
    });
    const output = pluginCliUsage([], registry.capabilities);
    for (const fact of ['TOPOS_BASE', 'child-label', 'leaf-label', 'TOPOS_TARGET', 'target-note']) {
      expect(output).toContain(fact);
    }
    registry.dispose();
  });

  it('空目录不产生帮助；旧预排版用法不再重复摘要，无用法时摘要兜底', () => {
    expect(pluginCliUsage([])).toBe('');
    const registry = createKernelPluginRegistry();
    registry.forPlugin('fixture.old').addCliCommand({
      name: 'old',
      summary: 'old-summary',
      usage: ['topos old <id>'],
      run: () => 0,
    });
    registry
      .forPlugin('fixture.minimal')
      .addCliCommand({ name: 'minimal', summary: 'minimal-summary', run: () => 0 });
    const output = pluginCliUsage(registry.cliCommands);
    expect(output).not.toContain('old-summary');
    expect(output).toContain('topos old <id>');
    expect(output).toContain('minimal-summary');
    registry.dispose();
  });
});
