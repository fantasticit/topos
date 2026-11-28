import {
  FileImage,
  Mail,
  MessagesSquare,
  BotMessageSquare,
  SquareTerminal,
  Hammer,
  Code2,
  MessageCircleQuestion,
  GraduationCap,
  KeyRound,
  FilePenLine,
  ContactRound,
  AppWindow,
  Keyboard,
  Cpu,
  ArchiveRestore,
  Target,
} from 'lucide-react';
import {
  BookOpen,
  SlidersVertical as Sliders,
  Blocks as SquaresFour,
  Brain,
  Calendar,
  Activity as Pulse,
  Mic as Microphone,
  CalendarClock as ClockCountdown,
  Workflow as FlowArrow,
  Image as ImageSquare,
  Images,
  Link,
  ListChecks,
  Package,
  Palette,
  PawPrint,
  Plug,
  Bot as Robot,
  Sparkles as Sparkle,
  Layers as StackSimple,
  UsersRound as UsersThree,
  type LucideIcon as Icon,
} from '@topos/ui/icons.js';

const SYMBOLS: Readonly<Record<string, Icon>> = {
  'file-image': FileImage,
  mail: Mail,
  'messages-square': MessagesSquare,
  'bot-message-square': BotMessageSquare,
  'square-terminal': SquareTerminal,
  hammer: Hammer,
  'code-xml': Code2,
  'message-circle-question': MessageCircleQuestion,
  'graduation-cap': GraduationCap,
  'key-round': KeyRound,
  'file-pen-line': FilePenLine,
  'contact-round': ContactRound,
  'app-window': AppWindow,
  keyboard: Keyboard,
  cpu: Cpu,
  'archive-restore': ArchiveRestore,
  target: Target,

  'book-open': BookOpen,
  brain: Brain,
  calendar: Calendar,
  pulse: Pulse,
  microphone: Microphone,
  'clock-countdown': ClockCountdown,
  'flow-arrow': FlowArrow,
  'image-square': ImageSquare,
  images: Images,
  link: Link,
  'list-checks': ListChecks,
  package: Package,
  palette: Palette,
  'paw-print': PawPrint,
  plug: Plug,
  robot: Robot,
  sparkle: Sparkle,
  'stack-simple': StackSimple,
  'users-three': UsersThree,
};

export function capabilityGlyphOf(
  icon: { readonly kind?: unknown; readonly name?: unknown } | null | undefined,
) {
  return icon?.kind === 'symbol' && typeof icon.name === 'string' ? SYMBOLS[icon.name] : undefined;
}

export function CapabilityGlyph({
  icon,
  size = 18,
}: {
  icon: { readonly kind: string; readonly name?: string | undefined } | undefined;
  size?: number;
}) {
  const symbol = icon?.kind === 'symbol' ? icon.name : undefined;
  const Glyph = capabilityGlyphOf(icon) ?? Plug;
  return <Glyph size={size} data-capability-glyph={symbol ?? 'plug'} />;
}

/** 缺少图标时按公开贡献类别选择，不按插件身份分支。 */
export function pluginCategoryGlyphOf(plugin: {
  readonly capability: { readonly icon: Readonly<Record<string, unknown>> | null };
  readonly controls?: readonly string[] | undefined;
  readonly surfaces: readonly { readonly slot: string }[];
}): Icon {
  const declared = capabilityGlyphOf(plugin.capability.icon);
  if (declared !== undefined) {
    return declared;
  }
  if (plugin.surfaces.some((surface) => surface.slot === 'route')) {
    return SquaresFour;
  }
  if (plugin.surfaces.some((surface) => surface.slot === 'settings')) {
    return Sliders;
  }
  return plugin.controls?.length ? StackSimple : Plug;
}
