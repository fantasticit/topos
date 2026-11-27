import {
  Archive,
  Palette,
  RefreshCw as ArrowsClockwise,
  FolderOpen,
  Stethoscope,
  ChartColumn as ChartBar,
  ChartLine,
  CircleHelp as CircleHalf,
  Database,
  FileUp as DownloadSimple,
  Gauge,
  HardDrive as HardDrives,
  Info,
  Keyboard,
  MonitorSmartphone as Monitor,
  MonitorUp as MonitorArrowUp,
  Waypoints as Network,
  CircleHelp as Question,
  ShieldCheck,
  Settings2,
  Sparkles as Sparkle,
  Boxes as SquaresFour,
  Users,
  Wrench,
} from '@topos/ui/icons.js';
import type { ComponentType } from 'react';
import type { SettingsNavItem } from './settings-nav.js';
import { PluginSurfaceIcon } from '@/shared/ui/PluginSurfaceIcon.js';

const ICONS: Readonly<Record<string, ComponentType<{ size?: number; strokeWidth?: number }>>> = {
  user: Settings2,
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
  const Icon = ICONS[item.key] ?? Settings2;
  return <Icon size={15} strokeWidth={1.8} />;
}
