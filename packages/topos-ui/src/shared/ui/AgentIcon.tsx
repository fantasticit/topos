import {
  Binoculars,
  Brain,
  Bug,
  Check,
  LoaderCircle as CircleNotch,
  MessageCircleMore as ChatCircleDots,
  MessagesSquare as Chats,
  ClipboardList as ClipboardText,
  Compass,
  Database,
  Download as DownloadSimple,
  Eraser,
  FileSearch as FileMagnifyingGlass,
  FileText,
  Workflow as FlowArrow,
  Hammer,
  Hourglass,
  Image as ImageIcon,
  ListChecks,
  Search as MagnifyingGlass,
  SquarePen as NotePencil,
  Package,
  Paintbrush as PaintBrush,
  Palette,
  Paperclip,
  PenLine as PencilSimple,
  Plug,
  Puzzle as PuzzlePiece,
  Bot as Robot,
  ShieldCheck,
  CircleStop as StopCircle,
  SquareTerminal as TerminalWindow,
  Type as TextAa,
  ListTree as TreeStructure,
  UserRoundPlus as UserPlus,
  UsersRound as UsersThree,
  Wrench,
  type LucideIcon as Icon,
} from '../../icons.js';

import type { AgentIconKey } from '../lib/agent-identity.js';

/**
 * 图标键 → Lucide 组件。**一处映射**：图标键活在纯函数模块里（用例直接跑），
 * 组件只在这里认领。
 *
 * 全套取自同一个图标集（Lucide），线宽与视框一致——混用图标集是一屏界面看起来
 * "拼出来的"最常见原因。
 */
const ICONS: Readonly<Record<AgentIconKey, Icon>> = {
  bot: Robot,
  eraser: Eraser,
  telescope: Binoculars,
  'list-tree': TreeStructure,
  'clipboard-check': ClipboardText,
  'shield-check': ShieldCheck,
  'pen-line': PencilSimple,
  'file-text': FileText,
  'file-pen': NotePencil,
  'square-pen': NotePencil,
  terminal: TerminalWindow,
  'file-search': FileMagnifyingGlass,
  search: MagnifyingGlass,
  puzzle: PuzzlePiece,
  'list-checks': ListChecks,
  'notebook-pen': NotePencil,
  database: Database,
  download: DownloadSimple,
  'users-round': UsersThree,
  'user-round-plus': UserPlus,
  'messages-square': Chats,
  workflow: FlowArrow,
  'message-question': ChatCircleDots,
  plug: Plug,
  wrench: Wrench,
  brain: Brain,
  bug: Bug,
  hammer: Hammer,
  compass: Compass,
  'package-check': Package,
  'package-open': Package,
  'package-search': Package,
  paperclip: Paperclip,
  image: ImageIcon,
  hourglass: Hourglass,
  'circle-stop': StopCircle,
  palette: Palette,
  paintbrush: PaintBrush,
  type: TextAa,
  'circle-notch': CircleNotch,
  check: Check,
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
