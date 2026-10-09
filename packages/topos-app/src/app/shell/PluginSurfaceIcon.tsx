import {
  BookOpen,
  Books,
  ClockCountdown,
  Pulse,
  PuzzlePiece,
  UsersThree,
} from '@phosphor-icons/react';

const ICONS: Record<string, typeof PuzzlePiece> = {
  'book-open': BookOpen,
  books: Books,
  'calendar-clock': ClockCountdown,
  pulse: Pulse,
  'users-round': UsersThree,
};

/** 插件声明语义图标名，宿主负责映射到统一图标库（Phosphor）。 */
export function PluginSurfaceIcon({ name, size = 16 }: { name: string; size?: number }) {
  const Icon = ICONS[name] ?? PuzzlePiece;
  return <Icon size={size} />;
}
