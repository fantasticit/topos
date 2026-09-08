import {
  Bot,
  BookOpen,
  Brain,
  CalendarClock,
  ImagePlus,
  Images,
  Layers3,
  Link2,
  ListTodo,
  PackageOpen,
  Palette,
  Plug,
  Sparkles,
  UsersRound,
  Workflow,
  type LucideIcon,
} from 'lucide-react';

const ICONS: Readonly<Record<string, LucideIcon>> = {
  work: ListTodo,
  subagent: Bot,
  team: UsersRound,
  workflow: Workflow,
  memory: Brain,
  context: Layers3,
  artifact: PackageOpen,
  skill: Sparkles,
  mcp: Plug,
  connectors: Link2,
  'app-theme': Palette,
  'image-understanding': Images,
  'image-generation': ImagePlus,
  wiki: BookOpen,
  automation: CalendarClock,
};

const DESCRIPTIONS: Readonly<Record<string, string>> = {
  work: '组织当前任务、后台作业与跨会话工作。',
  subagent: '将独立子任务交给代理执行并汇总结果。',
  team: '让多个专家围绕同一任务协作。',
  workflow: '按预先定义的步骤推进重复性工作。',
  memory: '检索既有记忆并整理本轮确认的信息。',
  context: '管理长内容与上下文容量，保持会话连续。',
  artifact: '在对话中展示、整理并保存任务产物。',
  skill: '发现、安装并为任务装载可复用技能。',
  mcp: '通过 MCP 服务扩展可调用的外部工具。',
  connectors: '连接消息通道并管理跨端任务投递。',
  'app-theme': '允许模型按需调整桌面外观设置。',
  'image-understanding': '识别图片并提取可供任务使用的信息。',
  'image-generation': '根据任务要求生成和编辑图片。',
  wiki: '维护工作区知识库及其结构化索引。',
  automation: '按计划自动启动任务并投递结果。',
};

export function CapabilityGlyph({ id, size = 18 }: { id: string; size?: number }) {
  const Icon = ICONS[id] ?? Plug;
  return <Icon size={size} data-capability-glyph={id} />;
}

export function capabilityDescriptionOf(id: string): string {
  return DESCRIPTIONS[id] ?? '扩展当前任务可以使用的能力。';
}
