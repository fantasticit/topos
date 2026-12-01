import { useState } from 'react';
import { desktopUpdateAdapter } from '@/platform/desktop/desktop-system.js';
import { useAutomaticUpdate } from '../application/use-automatic-update.js';

/** 与窗口组合一起常驻，侧栏收起或设置页打开不重置检查时钟。 */
export function AutomaticUpdateScheduler() {
  const [adapter] = useState(desktopUpdateAdapter);
  useAutomaticUpdate(adapter);
  return null;
}
