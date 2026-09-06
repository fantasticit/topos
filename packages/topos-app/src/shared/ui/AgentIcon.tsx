import {
  Bot,
  Brain,
  Bug,
  CircleStop,
  ClipboardCheck,
  Compass,
  Database,
  Download,
  Eraser,
  FilePen,
  FileSearch,
  FileText,
  Hammer,
  Hourglass,
  Image as ImageIcon,
  ListChecks,
  ListTree,
  MessageCircleQuestion,
  MessagesSquare,
  NotebookPen,
  PackageCheck,
  PackageOpen,
  PackageSearch,
  Paintbrush,
  Palette,
  Paperclip,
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

import type { AgentIconKey } from '../lib/agent-identity.js';

/**
 * 图标键 → Lucide 组件。**一处映射**：图标键活在纯函数模块里（用例直接跑），
 * 组件只在这里认领。
 *
 * 全套取自同一个图标集（Lucide），线宽与视框一致——混用图标集是一屏界面看起来
 * "拼出来的"最常见原因。
 */
const ICONS: Readonly<Record<AgentIconKey, LucideIcon>> = {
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
  const Icon = ICONS[props.icon];
  /*
   * `data-agent-icon` 只是一枚**符号键**，不是颜色/文案那类表现层细节——它让"卡片
   * 与面板画的是不是同一枚图标"这种身份一致性可以直接在 DOM 上核对，不必去比对
   * SVG 路径数据那种真正的表现层内容（那类比对才是 `no-presentation-assertion`
   * 要拦的东西）。
   */
  return <Icon size={props.size ?? 14} aria-hidden="true" data-agent-icon={props.icon} />;
}
