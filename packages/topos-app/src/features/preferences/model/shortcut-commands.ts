import type { AppShortcuts } from '@/features/preferences/model/app-shortcuts.js';

export const SHORTCUT_COMMANDS: readonly {
  id: keyof AppShortcuts;
  label: string;
  scope?: string;
}[] = [
  { id: 'openSettings', label: '打开设置', scope: '调整应用偏好' },
  { id: 'findConversation', label: '对话内搜索', scope: '查找当前对话中的内容' },
  { id: 'openCommandPalette', label: '打开命令面板', scope: '搜索页面与常用操作' },
  { id: 'newTask', label: '开始新对话', scope: '创建新的任务对话' },
  { id: 'stopGeneration', label: '停止生成', scope: '停止当前回复' },
  { id: 'previousTask', label: '上一个任务', scope: '切换到前一个任务' },
  { id: 'nextTask', label: '下一个任务', scope: '切换到后一个任务' },
  { id: 'nextAttention', label: '跳到下一个需要处理的任务' },
  { id: 'switchTask', label: '切换到侧栏第 1–9 个任务' },
  { id: 'renameTask', label: '重命名当前任务' },
  { id: 'archiveTask', label: '归档当前任务' },
  { id: 'openInWindow', label: '在新窗口打开当前任务' },
  { id: 'toggleSidebar', label: '收起或展开侧边栏', scope: '调整左侧导航显示' },
  { id: 'toggleSessionFiles', label: '切换右侧会话文件面板', scope: '查看当前任务的文件' },
  { id: 'focusComposer', label: '聚焦输入框', scope: '返回消息输入区域' },
  { id: 'toggleFullscreen', label: '进入或退出全屏', scope: '切换窗口显示方式' },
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
