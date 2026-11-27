import {
  Archive,
  Palette,
  ArrowsClockwise,
  FolderOpen,
  Stethoscope,
  ChartBar,
  ChartLine,
  CircleHalf,
  Database,
  DownloadSimple,
  Gauge,
  HardDrives,
  Info,
  Keyboard,
  Monitor,
  MonitorArrowUp,
  Network,
  Question,
  ShieldCheck,
  SlidersHorizontal,
  Sparkle,
  SquaresFour,
  Users,
  Wrench,
} from '@phosphor-icons/react';
import type { ComponentType } from 'react';
import type { SettingsNavItem } from './settings-nav.js';
import { PluginSurfaceIcon } from '@/shared/ui/PluginSurfaceIcon.js';

const ICONS: Readonly<Record<string, ComponentType<{ size?: number }>>> = {
  user: SlidersHorizontal,
  appearance: Palette,
  personalization: Sparkle,
  shortcuts: Keyboard,
  model: SquaresFour,
  'model-groups': Network,
  auxiliary: CircleHalf,
  'builtin-tools': Wrench,
  security: ShieldCheck,
  profile: Gauge,
  diagnostics: Stethoscope,
  archived: Archive,
  usage: ChartBar,
  'usage-history': ChartLine,
  help: Question,
  about: Info,
  remote: Monitor,
  shared: Users,
  workspace: HardDrives,
  workspaces: FolderOpen,
  'auto-actions': ArrowsClockwise,
  storage: Database,
  'task-island': MonitorArrowUp,
  'task-import': DownloadSimple,
};

/** 平台页面使用语义图标；扩展页面优先消费贡献清单，不按身份猜测图标。 */
export function settingsNavIcon(item: SettingsNavItem) {
  if (item.icon !== undefined) {
    return item.icon;
  }
  if (item.surface !== undefined) {
    return <PluginSurfaceIcon name={item.surface.icon} size={15} />;
  }
  const Icon = ICONS[item.key] ?? SlidersHorizontal;
  return <Icon size={15} />;
}
