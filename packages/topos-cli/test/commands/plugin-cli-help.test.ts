import { createKernelPluginRegistry } from '@topos/core';
import { describe, expect, it } from 'vitest';
import { builtinPluginCliContributions, pluginCliUsage } from '@/commands/plugin-cli.js';
import { pluginEnvironmentHelp, renderPluginCliHelp } from '@/commands/plugin-cli-help.js';
import { runCli } from '@/cli.js';
import { terminalWidth } from '@/terminal-width.js';

describe('插件帮助协议', () => {
  it('真实目录生成的帮助限制每行列宽，不让最长用法挤出描述', async () => {
    const { commands, capabilities } = await builtinPluginCliContributions();
    const output = pluginCliUsage(commands, capabilities);
    expect(Math.max(...output.split('\n').map(terminalWidth))).toBeLessThanOrEqual(78);
  });

  it('窄终端按中文显示宽度折行，长参数续行缩进且描述内容完整', () => {
    const registry = createKernelPluginRegistry();
    const args = `inspect ${'界'.repeat(40)}`;
    const description = '读取诊断数据并保持全部内容 '.repeat(8).trim();
    registry.forPlugin('fixture.narrow').addCliCommand({
      name: 'probe',
      summary: 'fixture-summary',
      help: [{ kind: 'command', args, description }],
      run: () => 0,
    });
    const lines = renderPluginCliHelp(registry.cliCommands, [], 40).split('\n');
    // fixture 仅有 ASCII 和汉字；独立计宽，防止实现与断言共享同一错误。
    const widthOf = (line: string) =>
      [...line].reduce((sum, char) => sum + (char.charCodeAt(0) > 127 ? 2 : 1), 0);
    expect(Math.max(...lines.map(widthOf))).toBeLessThanOrEqual(40);
    const syntaxLines = lines.filter((line) => line.includes('界'));
    expect(syntaxLines.length).toBeGreaterThan(1);
    expect(syntaxLines.every((line) => line.search(/\S/) === 4)).toBe(true);
    const normalized = lines.join('').replace(/\s/g, '');
    expect(normalized).toContain(
      `toposprobe${args.replace(/\s/g, '')}${description.replace(/\s/g, '')}`,
    );
    registry.dispose();
  });

  it('折行缩进变深后仍重新检查剩余参数，不溢出极窄终端', () => {
    const registry = createKernelPluginRegistry();
    registry.forPlugin('fixture.edge').addCliCommand({
      name: 'a',
      summary: 'description',
      help: [{ kind: 'command', args: `b ${'界'.repeat(20)}`, description: '说明'.repeat(20) }],
      run: () => 0,
    });
    for (const columns of [2, 8, 14, 24]) {
      const output = renderPluginCliHelp(registry.cliCommands, [], columns);
      expect(Math.max(...output.split('\n').map(terminalWidth))).toBeLessThanOrEqual(columns);
    }
    registry.dispose();
  });

  it('--help 的生产调用读取当前终端宽度，重定向或无效宽度使用有界默认值', async () => {
    const registry = createKernelPluginRegistry();
    const summary = '内容'.repeat(60);
    registry.forPlugin('fixture.terminal').addCliCommand({ name: 'probe', summary, run: () => 0 });
    const original = Object.getOwnPropertyDescriptor(process.stdout, 'columns');
    try {
      for (const columns of [40, 160, undefined, 0, Number.NaN]) {
        Object.defineProperty(process.stdout, 'columns', { configurable: true, value: columns });
        const output: string[] = [];
        expect(
          await runCli(
            ['--help'],
            { out: (line) => output.push(line), err: () => undefined },
            {
              pluginCliCommands: registry.cliCommands,
            },
          ),
        ).toBe(0);
        const text = output.join('\n');
        const pluginLines = text.slice(text.indexOf('  topos probe')).split('\n');
        expect(Math.max(...pluginLines.map(terminalWidth))).toBeLessThanOrEqual(
          columns === 40 ? 40 : 78,
        );
        expect(pluginLines.join('').replace(/\s/g, '')).toContain(summary);
      }
    } finally {
      if (original === undefined) {
        Reflect.deleteProperty(process.stdout, 'columns');
      } else {
        Object.defineProperty(process.stdout, 'columns', original);
      }
      registry.dispose();
    }
  });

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
    const unfolded = help.replace(/\s/g, '');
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
          expect(unfolded).toContain(note.replace(/\s/g, ''));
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
