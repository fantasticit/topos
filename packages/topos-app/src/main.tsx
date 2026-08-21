import { createRoot } from 'react-dom/client';

import { App } from './App.js';
import 'antd/dist/reset.css';
import './tokens.css';
// 玻璃**参数**全在 tokens.css；这一份只说「哪一面吃哪一档」，必须排在它后面。
import './glass-surfaces.css';
import './native-chrome.css';
import './markdown.css';

const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(<App />);
}
