import { BookOpen, ClockCountdown, PuzzlePiece, UsersThree } from '@phosphor-icons/react';

const ICONS: Record<string, typeof PuzzlePiece> = {
  'book-open': BookOpen,
  'calendar-clock': ClockCountdown,
  'users-round': UsersThree,
};

/** 插件声明语义图标名，宿主负责映射到统一图标库（Phosphor）。 */
export function PluginSurfaceIcon({ name }: { name: string }) {
  const Icon = ICONS[name] ?? PuzzlePiece;
  return <Icon size={16} />;
}
