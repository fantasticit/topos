import {
  BookOpen,
  GlobeSimple,
  Keyboard,
  Camera,
  ImageSquare,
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
} from '@phosphor-icons/react';

const ICONS: Record<string, typeof PuzzlePiece> = {
  'book-open': BookOpen,
  globe: GlobeSimple,
  keyboard: Keyboard,
  camera: Camera,
  'image-square': ImageSquare,
  palette: Palette,
  brain: Brain,
  mic: Microphone,
  microphone: Microphone,
  sparkle: Sparkle,
  'messages-square': Chats,
  books: Books,
  'calendar-clock': ClockCountdown,
  pulse: Pulse,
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
