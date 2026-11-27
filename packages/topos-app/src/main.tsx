import { createRoot } from 'react-dom/client';

import 'antd/dist/reset.css';
import { App } from './app/App.js';
import { TaskStatusWindow } from './app/composition/TaskStatusWindow.js';
import { isStatusWindow } from './platform/desktop/status-window.js';
import './shared/theme/tokens.css';
// UI 层材质：只作用于导航架与浮层，内容层不接这一层。
import './shared/theme/ui-material.css';
import './shared/theme/native-chrome.css';
import './shared/ui/markdown.css';

const root = document.getElementById('root');
if (root !== null) {
  const summary = new URLSearchParams(window.location.search).get('desktopSurface') === 'summary';
  const content = new URLSearchParams(window.location.search).get('desktopSurface') === 'content';
  createRoot(root).render(
    summary || content || isStatusWindow() ? (
      <TaskStatusWindow summary={summary} content={content} />
    ) : (
      <App />
    ),
  );
}
