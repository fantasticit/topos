import {
  BookOpen,
  Brain,
  ClockCountdown,
  FlowArrow,
  ImageSquare,
  Images,
  Link,
  ListChecks,
  Package,
  Palette,
  PawPrint,
  Plug,
  Robot,
  Sparkle,
  StackSimple,
  UsersThree,
  type Icon,
} from '@phosphor-icons/react';

const SYMBOLS: Readonly<Record<string, Icon>> = {
  'book-open': BookOpen,
  brain: Brain,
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

export function CapabilityGlyph({
  icon,
  size = 18,
}: {
  icon: { readonly kind: string; readonly name?: string | undefined } | undefined;
  size?: number;
}) {
  const symbol = icon?.kind === 'symbol' ? icon.name : undefined;
  const Glyph = symbol === undefined ? Plug : (SYMBOLS[symbol] ?? Plug);
  return <Glyph size={size} data-capability-glyph={symbol ?? 'plug'} />;
}
