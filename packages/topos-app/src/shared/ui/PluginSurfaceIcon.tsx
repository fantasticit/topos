import {
  BookOpen,
  Code,
  Folder,
  Monitor,
  Terminal,
  GitBranch,
  FileText,
  Envelope,
  GlobeSimple,
  Keyboard,
  Camera,
  ImageSquare,
  SlidersHorizontal,
  SidebarSimple,
  Tag,
  Brain,
  Microphone,
  Sparkle,
  Chats,
  Palette,
  Books,
  ClockCountdown,
  Pulse,
  PuzzlePiece,
  UsersThree,
  Columns,
  ArrowCounterClockwise,
} from '@phosphor-icons/react';

const ICONS: Record<string, typeof PuzzlePiece> = {
  code: Code,
  folder: Folder,
  monitor: Monitor,
  'terminal-square': Terminal,
  'git-branch': GitBranch,
  'file-text': FileText,
  mail: Envelope,
  'book-open': BookOpen,
  globe: GlobeSimple,
  keyboard: Keyboard,
  camera: Camera,
  'image-square': ImageSquare,
  sliders: SlidersHorizontal,
  sidebar: SidebarSimple,
  tag: Tag,
  palette: Palette,
  brain: Brain,
  mic: Microphone,
  microphone: Microphone,
  sparkle: Sparkle,
  'messages-square': Chats,
  books: Books,
  'calendar-clock': ClockCountdown,
  pulse: Pulse,
  columns: Columns,
  'reset-layout': ArrowCounterClockwise,
  'users-round': UsersThree,
};

/** 插件声明的语义图标名 → 统一图标库里的那一枚；认不出的落到通用拼图。 */
export function pluginSurfaceIconOf(name: string): typeof PuzzlePiece {
  return ICONS[name] ?? PuzzlePiece;
}

/** 插件声明语义图标名，宿主负责映射到统一图标库（Phosphor）。 */
export function PluginSurfaceIcon({ name, size = 16 }: { name: string; size?: number }) {
  const Icon = pluginSurfaceIconOf(name);
  return <Icon size={size} />;
}
