/**
 * 成员卡界面的入口（`transcript-card` 槽 `member-cards`，design §23.22）。
 */
import 'antd/dist/reset.css';
import '@topos/ui/shared/theme/tokens.css';
import '@topos/ui/shared/ui/markdown.css';
import { connectPluginSurface } from '@topos/plugin-ui-api';
import { createRoot } from 'react-dom/client';

import { MEMBER_CARDS_SURFACE } from '../protocol/member-cards.js';
import { paintSurfaceRoot, reportHeight, surfaceAppearanceOf } from '../surface-shared/platform.js';
import { MemberCardsApp } from './MemberCardsApp.js';
import { reportMemberPositions } from './report-member-positions.js';
import './standalone.css';

export async function mountMemberCards(element: HTMLElement): Promise<() => void> {
  const client = await connectPluginSurface(MEMBER_CARDS_SURFACE, { waitForThemeCommit: true });
  const appearance = await surfaceAppearanceOf(client);
  paintSurfaceRoot(document.documentElement, appearance);
  const root = createRoot(element);
  root.render(<MemberCardsApp client={client} appearance={appearance} />);
  const stop =
    client.supportsRevealOffsets === true
      ? reportMemberPositions(client, element)
      : reportHeight(client, element);
  return () => {
    stop();
    root.unmount();
    client.close();
  };
}

const element = document.querySelector<HTMLElement>('#root');
if (element !== null) {
  void mountMemberCards(element).catch(() => {
    element.dataset['surfaceState'] = 'failed';
  });
}
