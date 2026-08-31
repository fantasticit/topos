import type { PluginCliCommand } from '@topos/core';
import { parseSkill } from './args.js';
import { skillCommand } from './command.js';

export const SKILL_CLI_COMMAND: PluginCliCommand = {
  name: 'skill',
  summary: '管理技能',
  help: [
    { kind: 'command', args: 'list', description: '列出模型可用的技能。' },
    { kind: 'note', text: '合并内置技能、用户目录 <home>/skills 与工作区目录 <ws>/skills。' },
    { kind: 'command', args: 'add <源>', description: '从本地目录或 Git 地址安装技能。' },
    {
      kind: 'option',
      syntax: '--as <名>',
      description: '以指定名称安装；源中只有一个技能时可用。',
    },
    { kind: 'option', syntax: '--force', description: '覆盖同名技能；默认拒绝覆盖。' },
    { kind: 'note', text: '技能正文会进入模型上下文，请在安装前审阅内容。' },
    { kind: 'command', args: 'remove <名>', description: '移除指定技能。' },
  ],
  run(context) {
    const command = parseSkill(context.argv);
    if (command.kind === 'usage-error') {
      context.io.err(command.message);
      return 2;
    }

    return skillCommand(command, context);
  },
};
export { SKILL_NOT_WRITABLE_CODE } from './command.js';
