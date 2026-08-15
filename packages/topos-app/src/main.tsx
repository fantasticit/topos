import { createRoot } from 'react-dom/client';

import { App } from './App.js';
import 'antd/dist/reset.css';
import './tokens.css';

const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(<App />);
}
