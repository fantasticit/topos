import type { PluginCliCommand } from '@topos/core';
import { parseSkill } from './args.js';
import { skillCommand } from './command.js';

export const SKILL_CLI_COMMAND: PluginCliCommand = {
  name: 'skill',
  summary: '管理技能',
  usage: [
    '  topos skill list              列出**模型看得见的那一份**技能清单（三层叠加：',
    '                                包自带 + <home>/skills + <ws>/skills）',
    '  topos skill add <源>          从**本地目录**或 **git 地址**装一份技能',
    '    --as <名>                   改名装（源里只有一个技能时可用）',
    '    --force                     覆盖同名的那一份（缺省拒绝，不静默覆盖）',
    '                                技能正文会原样进模型上下文——装之前自己读一遍。',
    '  topos skill remove <名>',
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
