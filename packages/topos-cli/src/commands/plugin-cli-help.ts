import type { KernelPluginRegistrar, PluginCliCommand } from '@topos/core';
import { enabledPluginCapabilities } from './plugin-capabilities.js';
import { terminalWidth } from '../terminal-width.js';

type Capabilities = KernelPluginRegistrar['capabilities'];

/** 帮助与运行使用同一依赖裁决；不把包依赖或可选服务依赖当成能力依赖。 */
export function pluginEnvironmentHelp(capabilities: Capabilities) {
  const enabled = enabledPluginCapabilities(capabilities, {});
  return {
    switches: capabilities.flatMap(({ contribution }) => {
      if (contribution.envKey === undefined) {
        return [];
      }
      const remaining = enabledPluginCapabilities(capabilities, { [contribution.envKey]: '0' });
      return [
        {
          key: contribution.envKey,
          label: contribution.label ?? contribution.id,
          disabledDependents: capabilities
            .map((entry) => entry.contribution)
            .filter(
              (item) =>
                item.id !== contribution.id && enabled.has(item.id) && !remaining.has(item.id),
            )
            .map((item) => item.label ?? item.id),
        },
      ];
    }),
    settings: capabilities.flatMap(({ contribution }) => contribution.environment ?? []),
  };
}

interface HelpRow {
  readonly syntax: string;
  readonly description: string;
  readonly indent: number;
  readonly note?: boolean;
}

function commandRows(command: PluginCliCommand): readonly HelpRow[] {
  if (command.help !== undefined && command.help.length > 0) {
    return command.help.map((row) => {
      if (row.kind === 'note') {
        return { syntax: row.text, description: '', indent: 4, note: true };
      }
      if (row.kind === 'option') {
        return { syntax: row.syntax, description: row.description, indent: 4 };
      }
      return {
        syntax: `topos ${command.name}${row.args === '' ? '' : ` ${row.args}`}`,
        description: row.description,
        indent: 2,
      };
    });
  }
  if (command.usage !== undefined && command.usage.length > 0) {
    return command.usage.map((line) => ({
      syntax: line.trim(),
      description: '',
      indent: 4,
      note: true,
    }));
  }
  return [{ syntax: `topos ${command.name}`, description: command.summary, indent: 2 }];
}

function renderRows(rows: readonly HelpRow[]): readonly string[] {
  const column =
    Math.max(
      0,
      ...rows.filter((row) => !row.note).map((row) => row.indent + terminalWidth(row.syntax)),
    ) + 2;
  return rows.map((row) => {
    const lead = `${' '.repeat(row.indent)}${row.syntax}`;
    return row.description === ''
      ? lead
      : `${lead}${' '.repeat(column - terminalWidth(lead))}${row.description}`;
  });
}

/** 插件提供语义，CLI 统一排版。环境开关与取值配置各有独立分组。 */
export function renderPluginCliHelp(
  commands: KernelPluginRegistrar['cliCommands'],
  capabilities: Capabilities,
): string {
  const sections: string[] = [];
  const rows = commands.flatMap(({ command }) => commandRows(command));
  if (rows.length > 0) {
    sections.push(`\n官方插件命令：\n${renderRows(rows).join('\n')}`);
  }
  const { switches, settings } = pluginEnvironmentHelp(capabilities);
  if (switches.length > 0) {
    sections.push(
      `\n插件能力开关：\n${renderRows(
        switches.map((item) => ({
          syntax: item.key,
          indent: 2,
          description: `${item.label} 开关（默认开启，设 0 关闭）。${item.disabledDependents.length === 0 ? '' : `关闭后同时停用：${item.disabledDependents.join('、')}。`}`,
        })),
      ).join('\n')}`,
    );
  }
  if (settings.length > 0) {
    sections.push(
      `\n插件配置参数：\n${renderRows(
        settings.flatMap((item) => [
          { syntax: item.key, description: item.description, indent: 2 },
          ...(item.notes ?? []).map((note) => ({
            syntax: note,
            description: '',
            indent: 4,
            note: true,
          })),
        ]),
      ).join('\n')}`,
    );
  }
  return sections.join('');
}
