import {
  Bot,
  Brain,
  ClipboardCheck,
  Compass,
  Hammer,
  ListTree,
  PackageCheck,
  PenLine,
  Telescope,
  UsersRound,
  type LucideIcon,
} from 'lucide-react';

const ICONS: Readonly<Record<string, LucideIcon>> = {
  bot: Bot,
  brain: Brain,
  'clipboard-check': ClipboardCheck,
  compass: Compass,
  hammer: Hammer,
  'list-tree': ListTree,
  'package-check': PackageCheck,
  'pen-line': PenLine,
  telescope: Telescope,
  'users-round': UsersRound,
};
export function AgentIcon(props: { icon: string; size?: number | undefined }) {
  const Icon = ICONS[props.icon] ?? Bot;
  return <Icon size={props.size ?? 18} aria-hidden="true" />;
}
