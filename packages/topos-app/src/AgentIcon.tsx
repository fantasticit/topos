import {
  Bot,
  CircleStop,
  Eraser,
  Brain,
  Bug,
  Compass,
  Image as ImageIcon,
  PackageCheck,
  PackageOpen,
  PackageSearch,
  Paperclip,
  ClipboardCheck,
  Database,
  Download,
  FilePen,
  Hammer,
  Hourglass,
  FileSearch,
  FileText,
  ListChecks,
  ListTree,
  MessageCircleQuestion,
  MessagesSquare,
  NotebookPen,
  Paintbrush,
  Palette,
  PenLine,
  Plug,
  Puzzle,
  Search,
  ShieldCheck,
  SquarePen,
  SquareTerminal,
  Telescope,
  Type,
  UserRoundPlus,
  UsersRound,
  Workflow,
  Wrench,
  type LucideIcon,
} from 'lucide-react';

import { useSyncExternalStore } from 'react';
import { appPresentations } from './ui-extensions.js';
import {
  FALLBACK_ICON,
  isBuiltinAgentIconKey,
  type AgentIconKey,
  type BuiltinAgentIconKey,
} from './agent-icon-keys.js';

/**
 * 宿主兼容 token → Lucide 组件。插件图标走下方通用 SVG 分支，不扩这份映射。
 */
const ICONS: Readonly<Record<BuiltinAgentIconKey, LucideIcon>> = {
  bot: Bot,
  eraser: Eraser,
  telescope: Telescope,
  'list-tree': ListTree,
  'clipboard-check': ClipboardCheck,
  'shield-check': ShieldCheck,
  'pen-line': PenLine,
  'file-text': FileText,
  'file-pen': FilePen,
  'square-pen': SquarePen,
  terminal: SquareTerminal,
  'file-search': FileSearch,
  search: Search,
  puzzle: Puzzle,
  'list-checks': ListChecks,
  'notebook-pen': NotebookPen,
  database: Database,
  download: Download,
  'users-round': UsersRound,
  'user-round-plus': UserRoundPlus,
  'messages-square': MessagesSquare,
  workflow: Workflow,
  'message-question': MessageCircleQuestion,
  plug: Plug,
  wrench: Wrench,
  brain: Brain,
  bug: Bug,
  hammer: Hammer,
  compass: Compass,
  'package-check': PackageCheck,
  'package-open': PackageOpen,
  'package-search': PackageSearch,
  paperclip: Paperclip,
  image: ImageIcon,
  hourglass: Hourglass,
  'circle-stop': CircleStop,
  palette: Palette,
  paintbrush: Paintbrush,
  type: Type,
};

export function AgentIcon(props: { icon: AgentIconKey; size?: number }) {
  const geometry = useSyncExternalStore(
    appPresentations.subscribe,
    () => appPresentations.icon(props.icon),
    () => undefined,
  );
  if (geometry !== undefined) {
    return (
      <svg
        width={props.size ?? 14}
        height={props.size ?? 14}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
        data-agent-icon={props.icon}
      >
        {geometry.paths.map((path, index) => (
          <path key={index} d={path} />
        ))}
      </svg>
    );
  }
  const key = isBuiltinAgentIconKey(props.icon) ? props.icon : FALLBACK_ICON;
  const Icon = ICONS[key];
  /*
   * `data-agent-icon` 只是一枚**符号键**，不是颜色/文案那类表现层细节——它让"卡片
   * 与面板画的是不是同一枚图标"这种身份一致性可以直接在 DOM 上核对，不必去比对
   * SVG 路径数据那种真正的表现层内容（那类比对才是 `no-presentation-assertion`
   * 要拦的东西）。
   */
  return <Icon size={props.size ?? 14} aria-hidden="true" data-agent-icon={key} />;
}
