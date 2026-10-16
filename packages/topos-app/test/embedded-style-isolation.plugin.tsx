/** embedded 包夹具：与真实插件同样自带一份 antd，并用同一份主题渲染。 */
import { Button, ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';

import { antdTheme } from '@topos/ui/shared/theme/antd-theme.js';

export function mountPluginSurface(element: HTMLElement): () => void {
  const root = createRoot(element);
  root.render(
    <ConfigProvider theme={antdTheme('light')}>
      <Button type="primary">插件按钮</Button>
    </ConfigProvider>,
  );
  return () => root.unmount();
}
