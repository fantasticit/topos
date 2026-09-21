import { createRoot } from 'react-dom/client';

import 'antd/dist/reset.css';
import { App } from './app/App.js';
import { startBrowserGlassRuntime } from './shared/theme/glass-runtime.js';
import './shared/theme/tokens.css';
import './shared/theme/ui-material.css';
import './shared/theme/glass-surfaces.css';
import './shared/theme/native-chrome.css';
import './shared/ui/markdown.css';

startBrowserGlassRuntime();
const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(<App />);
}
