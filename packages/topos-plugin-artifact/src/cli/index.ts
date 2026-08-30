import type { PluginCliCommand } from '@topos/core';
import { parseArtifact } from './args.js';
import { artifactCommand, libraryCommand } from './command.js';
import { parseLibrary } from './args.js';

export const ARTIFACT_CLI_COMMAND: PluginCliCommand = {
  name: 'artifact',
  summary: '管理产物',
  usage: [
    '  topos artifact list           列出本工作区的产物（交付物，不是工作区里的所有文件）',
    '    --run <id>                  只看某次运行产出的',
    '    --kind <k>                  按粗分类筛（document / image / archive / data / code / report / other）',
    '    --label <l>                 按标签筛',
    '    --history                   展开版本链的历史环节（缺省只列每条链的最新一环）',
    '  topos artifact show <id>      详情：溯源、大小、摘要、取回命令，以及可得的摘录',
    '  topos artifact get <id>       取回内容到本地',
    '    -o <目录>                   落点，缺省当前目录',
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
  usage: [
    '  topos library [--search <q>]  资料库浏览。**含已过期清理的墓碑**——「东西去哪了」要答得上来',
    '    --all                       跨**所有**工作空间列举（缺省只看当前那个）',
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
