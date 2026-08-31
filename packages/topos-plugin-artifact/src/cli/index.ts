import type { PluginCliCommand } from '@topos/core';
import { parseArtifact } from './args.js';
import { artifactCommand, libraryCommand } from './command.js';
import { parseLibrary } from './args.js';

export const ARTIFACT_CLI_COMMAND: PluginCliCommand = {
  name: 'artifact',
  summary: '管理产物',
  help: [
    { kind: 'command', args: 'list', description: '列出当前工作区的交付产物。' },
    { kind: 'option', syntax: '--run <id>', description: '仅列出指定运行的产物。' },
    {
      kind: 'option',
      syntax: '--kind <k>',
      description: '按类型筛选：document / image / archive / data / code / report / other。',
    },
    { kind: 'option', syntax: '--label <l>', description: '按标签筛选。' },
    { kind: 'option', syntax: '--history', description: '包含历史版本；默认仅显示最新版本。' },
    { kind: 'command', args: 'show <id>', description: '查看来源、大小、摘要与取回方式。' },
    { kind: 'command', args: 'get <id>', description: '将产物下载到本地。' },
    { kind: 'option', syntax: '-o <目录>', description: '指定保存目录，默认当前目录。' },
  ],
  run(context) {
    const command = parseArtifact(context.argv);
    if (command.kind === 'usage-error') {
      context.io.err(command.message);
      return 2;
    }
    if (command.kind !== 'artifact') {
      throw new Error('产物命令解析返回了不匹配的命令类型。');
    }
    return artifactCommand(command, context);
  },
};
export const LIBRARY_CLI_COMMAND: PluginCliCommand = {
  name: 'library',
  summary: '浏览资料库',
  help: [
    {
      kind: 'command',
      args: '[--search <q>]',
      description: '浏览资料库，包括已过期清理的产物记录。',
    },
    { kind: 'option', syntax: '--all', description: '搜索所有工作区；默认仅当前工作区。' },
  ],
  run(context) {
    const command = parseLibrary(context.argv);
    if (command.kind === 'usage-error') {
      context.io.err(command.message);
      return 2;
    }
    if (command.kind !== 'library') {
      throw new Error('资料库命令解析返回了不匹配的命令类型。');
    }
    return libraryCommand(command.search, context, command.all);
  },
};
