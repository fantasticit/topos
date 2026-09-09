import { BookOpen, CalendarClock, Blocks, UsersRound } from 'lucide-react';

const ICONS: Record<string, typeof Blocks> = {
  'book-open': BookOpen,
  'calendar-clock': CalendarClock,
  'users-round': UsersRound,
};

/** 插件声明语义图标名，宿主负责映射到统一图标库。 */
export function PluginSurfaceIcon({ name }: { name: string }) {
  const Icon = ICONS[name] ?? Blocks;
  return <Icon size={16} />;
}
