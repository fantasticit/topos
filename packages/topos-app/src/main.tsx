import { createRoot } from 'react-dom/client';

import 'antd/dist/reset.css';
import { App } from './app/App.js';
import './shared/theme/tokens.css';
// 液态玻璃的材质参数与表面映射独立成层，且只在对应原生主题开启时生效。
import './shared/theme/liquid-glass.css';
import './shared/theme/native-chrome.css';
import './shared/ui/markdown.css';

const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(<App />);
}
