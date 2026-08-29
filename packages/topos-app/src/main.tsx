import { createRoot } from 'react-dom/client';

import { App } from './App.js';
import 'antd/dist/reset.css';
import './tokens.css';
// 液态玻璃的材质参数与表面映射独立成层，且只在对应原生主题开启时生效。
import './liquid-glass.css';
import './native-chrome.css';
import './markdown.css';

const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(<App />);
}
