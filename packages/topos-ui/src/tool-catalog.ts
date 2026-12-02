/** 内置工具在工具目录与能力选择中的共用用户措辞；扩展名称由贡献所有者提供。 */
export const TOOL_CATEGORIES = [
  { id: 'files', title: '文件' },
  { id: 'commands', title: '命令' },
  { id: 'interaction', title: '交互' },
  { id: 'extensions', title: '扩展能力' },
] as const;
type Category = (typeof TOOL_CATEGORIES)[number]['id'];
const definitions: Readonly<
  Record<string, { title: string; description: string; category: Category }>
> = {
  Read: { title: '读取文件', description: '读取工作区中的文件内容。', category: 'files' },
  Write: { title: '写入文件', description: '创建文件或保存完整内容。', category: 'files' },
  Edit: { title: '编辑文件', description: '修改已有文件中的指定内容。', category: 'files' },
  Glob: { title: '查找文件', description: '按文件名或路径查找工作区文件。', category: 'files' },
  Grep: { title: '搜索文件内容', description: '在工作区文件中查找文字。', category: 'files' },
  Bash: {
    title: '执行命令',
    description: '在允许的工作目录中运行命令，每次操作独立执行。',
    category: 'commands',
  },
  PowerShell: {
    title: '执行系统命令',
    description: '在允许的工作目录中运行系统命令，每次操作独立执行。',
    category: 'commands',
  },
  BackgroundOutput: {
    title: '查看后台命令输出',
    description: '读取正在后台执行的命令输出。',
    category: 'commands',
  },
  BackgroundKill: {
    title: '停止后台命令',
    description: '停止当前任务启动的后台命令。',
    category: 'commands',
  },
  ask_user: {
    title: '向用户提问',
    description: '获取需要用户确认的信息。',
    category: 'interaction',
  },
};
export function toolCatalogPresentation(key: string, title: string, description = '') {
  return Object.hasOwn(definitions, key)
    ? definitions[key]!
    : { title, description, category: 'extensions' as const };
}
