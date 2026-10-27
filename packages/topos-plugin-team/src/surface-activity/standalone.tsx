/**
 * 团队活动分区的入口（`conversation-inspector` 槽 `team-activity`，硬切 C6-5）。
 */
import 'antd/dist/reset.css';
import '@topos/ui/shared/theme/tokens.css';
import '@topos/ui/shared/ui/markdown.css';
import { connectPluginSurface } from '@topos/plugin-ui-api';
import { createRoot } from 'react-dom/client';

import { TEAM_ACTIVITY_SURFACE } from '../protocol/member-cards.js';
import { paintSurfaceRoot, surfaceAppearanceOf } from '../surface-shared/platform.js';
import { TeamActivitySurface } from './TeamActivitySurface.js';
import '../surface-cards/standalone.css';

export async function mountTeamActivity(element: HTMLElement): Promise<() => void> {
  const client = await connectPluginSurface(TEAM_ACTIVITY_SURFACE, { waitForThemeCommit: true });
  const appearance = await surfaceAppearanceOf(client);
  paintSurfaceRoot(document.documentElement, appearance);
  const root = createRoot(element);
  root.render(<TeamActivitySurface client={client} appearance={appearance} root={element} />);
  return () => {
    root.unmount();
    client.close();
  };
}

const element = document.querySelector<HTMLElement>('#root');
if (element !== null) {
  void mountTeamActivity(element).catch(() => {
    element.dataset['surfaceState'] = 'failed';
  });
}
