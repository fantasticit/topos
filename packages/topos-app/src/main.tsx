import { createRoot } from 'react-dom/client';
import { DESKTOP_PET_STANDALONE_CHANNEL } from '@topos/plugin-desktop-pet/browser';

import 'antd/dist/reset.css';
import { App } from './app/App.js';
import { StandaloneDesktopPet } from './features/conversation/index.js';
import {
  readStandalonePetSnapshot,
  resizeStandalonePet,
  setStandalonePetVisible,
  setStandalonePetHitRegion,
  setStandalonePetInputBusy,
  showMainWindow,
  standalonePetSnapshotOf,
  standalonePetWindowPort,
} from './platform/desktop/standalone-pet-window.js';
import './shared/theme/tokens.css';
// UI 层材质：只作用于导航架与浮层，内容层不接这一层。
import './shared/theme/ui-material.css';
import './shared/theme/native-chrome.css';
import './shared/ui/markdown.css';

const root = document.getElementById('root');
if (root !== null) {
  const standalonePet =
    new URLSearchParams(window.location.search).get('surface') === 'desktop-pet';
  if (standalonePet) {
    document.documentElement.dataset.surface = 'desktop-pet';
  }
  createRoot(root).render(
    standalonePet ? (
      <StandaloneDesktopPet
        initialSnapshot={readStandalonePetSnapshot(window.localStorage)}
        snapshotOf={standalonePetSnapshotOf}
        channelName={DESKTOP_PET_STANDALONE_CHANNEL}
        onShowMain={() => showMainWindow(window)}
        windowPort={standalonePetWindowPort(window)}
        onHitRegion={(rect) => setStandalonePetHitRegion(window, rect)}
        onInputBusy={(busy) => setStandalonePetInputBusy(window, busy)}
        onClose={() => setStandalonePetVisible(window, false)}
        onRestoreVisibility={(visible) => setStandalonePetVisible(window, visible)}
        onWindowResize={(scale) => resizeStandalonePet(window, scale)}
      />
    ) : (
      <App />
    ),
  );
}
