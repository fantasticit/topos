import { Button, ConfigProvider, Dropdown, Popover, Tooltip } from 'antd';
import { createRoot } from 'react-dom/client';

import { antdTheme } from '@/shared/theme/antd-theme';
import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';
import 'antd/dist/reset.css';

/**
 * 三种带箭头的浮层各摆一个，触发器落在视口正中——箭头是否「跳」要靠真实几何判定，
 * 触发器贴边会引入自动翻转，量出来的差值就说不清是翻转还是动画造成的。
 */
function Fixture() {
  return (
    <ConfigProvider theme={antdTheme('light')}>
      <div
        style={{
          height: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 48,
        }}
      >
        <Tooltip title="提示内容" placement="top">
          <Button data-probe="tooltip">提示</Button>
        </Tooltip>
        <Popover content="气泡内容" title="标题" placement="top">
          <Button data-probe="popover">气泡</Button>
        </Popover>
        <Dropdown arrow placement="top" menu={{ items: [{ key: 'one', label: '第一项' }] }}>
          <Button data-probe="dropdown">菜单</Button>
        </Dropdown>
      </div>
    </ConfigProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);
