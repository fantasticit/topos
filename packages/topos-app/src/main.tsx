import { createRoot } from 'react-dom/client';

import 'antd/dist/reset.css';
import { App } from './app/App.js';
import { DesktopSurfaceWindow } from './app/composition/DesktopSurfaceWindow.js';
import { taskWindowTargetOf } from './app/composition/task-window.js';
import './shared/theme/tokens.css';
// UI 层材质：只作用于导航架与浮层，内容层不接这一层。
import './shared/theme/ui-material.css';
import './shared/theme/native-chrome.css';
import './shared/ui/markdown.css';

const root = document.getElementById('root');
if (root !== null) {
  const surface = new URLSearchParams(window.location.search).get('desktopSurface');
  const summary = surface === 'summary';
  const content = surface === 'content';
  // 任务窗口（U20）是同一个工作区组合，只开在一条任务上。
  const taskWindow = taskWindowTargetOf(window.location.search);
  createRoot(root).render(
    summary || content ? (
      <DesktopSurfaceWindow summary={summary} content={content} />
    ) : (
      <App taskWindow={taskWindow} />
    ),
  );
}
