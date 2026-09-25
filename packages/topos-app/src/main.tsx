import { createRoot } from 'react-dom/client';

import 'antd/dist/reset.css';
import { App } from './app/App.js';
import { StandaloneDesktopPet } from './features/conversation/index.js';
import {
  quitApplication,
  readStandalonePetSnapshot,
  resizeStandalonePet,
  setStandalonePetVisible,
  showMainWindow,
  startStandalonePetDrag,
  STANDALONE_PET_CHANNEL,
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
        channelName={STANDALONE_PET_CHANNEL}
        onShowMain={() => showMainWindow(window)}
        onWindowDrag={() => startStandalonePetDrag(window)}
        onQuit={() => quitApplication(window)}
        onRestoreVisibility={(visible) => setStandalonePetVisible(window, visible)}
        onWindowResize={(scale) => resizeStandalonePet(window, scale)}
      />
    ) : (
      <App />
    ),
  );
}
