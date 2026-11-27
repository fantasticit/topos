import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { AppSettings } from '@/app/composition/AppSettings.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import 'antd/dist/reset.css';

/** 真实组件的断线验收夹具：没有宿主，不提供样本版本、设备、任务或计量。 */
const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset.scheme = scheme;
const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <ConfigProvider locale={zhCN} theme={antdTheme(scheme)} button={{ autoInsertSpace: false }}>
      <AppSettings initialPane={query.get('pane') ?? 'about'} dispatch={() => undefined} />
    </ConfigProvider>,
  );
}
