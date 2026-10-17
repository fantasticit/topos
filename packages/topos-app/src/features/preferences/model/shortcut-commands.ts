import type { AppShortcuts } from '@/features/preferences/model/app-shortcuts.js';

export const SHORTCUT_COMMANDS: readonly {
  id: keyof AppShortcuts;
  label: string;
  scope?: string;
}[] = [
  { id: 'openSettings', label: '打开设置' },
  { id: 'findConversation', label: '对话内搜索' },
  { id: 'openCommandPalette', label: '打开命令面板' },
  { id: 'newTask', label: '开始新对话' },
  { id: 'stopGeneration', label: '停止生成' },
  { id: 'previousTask', label: '上一个任务' },
  { id: 'nextTask', label: '下一个任务' },
  { id: 'toggleSidebar', label: '收起或展开侧边栏' },
  { id: 'toggleSessionFiles', label: '切换右侧会话文件面板' },
  { id: 'focusComposer', label: '聚焦输入框' },
  { id: 'toggleFullscreen', label: '进入或退出全屏' },
  { id: 'toggleWindow', label: '唤起或隐藏主窗口', scope: '系统全局 · 桌面端' },
];

export const FIXED_SHORTCUTS = [
  { id: 'increaseType', label: '放大内容字号', binding: 'modifier|Equal' },
  { id: 'decreaseType', label: '缩小内容字号', binding: 'modifier|Minus' },
  { id: 'resetType', label: '重置内容字号', binding: 'modifier|Digit0' },
  { id: 'mention', label: '唤起文件选择器', binding: '@', literal: true },
  { id: 'slash', label: '唤起斜杠命令', binding: '/', literal: true },
] as const;

export function conflictingCommand(
  shortcuts: AppShortcuts,
  field: keyof AppShortcuts,
  binding: string,
): string | undefined {
  if (binding === 'none') {
    return undefined;
  }
  const fixedBinding = binding.replace('modifier|shift|Equal', 'modifier|Equal');
  return (
    SHORTCUT_COMMANDS.find((command) => command.id !== field && shortcuts[command.id] === binding)
      ?.label ?? FIXED_SHORTCUTS.find((command) => command.binding === fixedBinding)?.label
  );
}
