/** 真实输入组件及样式校准；全部数据为本地夹具，不连接宿主或发送任务。 */
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button, ConfigProvider, Dropdown, Modal, Popover, Tooltip } from 'antd';
import { CommandPalette } from '@/features/command-palette/ui/CommandPalette.js';
import { DEFAULT_APP_SHORTCUTS } from '@/features/preferences/model/index.js';
import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import { startBrowserGlassRuntime } from '@/shared/theme/glass-runtime.js';
import shell from '@/shared/ui/layout.module.css';
import sidebar from '@/shared/ui/sidebar.module.css';
import preview from './material-preview.module.css';
import 'antd/dist/reset.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';
import '@/shared/theme/glass-surfaces.css';
import '@/shared/theme/antd-button.css';

function Preview() {
  const [dark, setDark] = useState(false);
  const [palette, setPalette] = useState(false);
  const [modal, setModal] = useState(false);
  const [result, setResult] = useState('本地材质校准，不发送任务');
  return (
    <ConfigProvider theme={antdTheme(dark ? 'dark' : 'light')}>
      <CommandPalette
        open={palette}
        shortcuts={DEFAULT_APP_SHORTCUTS}
        workspaceId="calibration"
        sessions={[]}
        workspaces={[{ id: 'calibration', name: '校准工作区' }]}
        files={[]}
        busy={false}
        scheme={dark ? 'dark' : 'light'}
        onClose={() => setPalette(false)}
        onAction={() => setPalette(false)}
      />
      <Modal open={modal} title="蒙层校准" footer={null} onCancel={() => setModal(false)}>
        普通模态蒙层对照
      </Modal>
      <div className={shell.root}>
        <div
          className={`ant-layout ${preview.backdrop ?? ''}`}
          style={{ display: 'flex', flexDirection: 'row' }}
        >
          <aside
            className="ant-layout-sider"
            data-glass-surface="navigation"
            style={{ width: 250, flexShrink: 0 }}
          >
            <div className={sidebar.sider}>
              <h2>象外</h2>
              <Button
                onClick={() => {
                  const next = !dark;
                  setDark(next);
                  document.documentElement.dataset.scheme = next ? 'dark' : 'light';
                }}
              >
                切换亮暗
              </Button>
              <Dropdown
                trigger={['click']}
                menu={{
                  items: [
                    { key: 'open', label: '打开文件夹' },
                    { key: 'rename', label: '重命名' },
                    { key: 'remove', label: '从列表中移除', danger: true },
                  ],
                  onClick: () => setResult('仅本地菜单回调'),
                }}
              >
                <Button>校准工作区 ···</Button>
              </Dropdown>
              <Button onClick={() => setPalette(true)}>命令面板校准</Button>
              <Button onClick={() => setModal(true)}>普通弹窗校准</Button>
              <Popover trigger="click" content="仅本地浮层校准">
                <Button>Popover 校准</Button>
              </Popover>
              {/*
               * 提示条也要摆上来校准。它是这一页上**唯一一处 antd 自己带主题色**的浮层
               * （缺省是深底浅字），而这一页改的每一条浮层规则都会扫到它——少了它，
               * 「提示条被改成了一块浅色牌子、字也跟着看不清」这种事在这一页上看不见。
               */}
              <Tooltip title="仅本地提示条校准" open placement="right">
                <Button data-tooltip-probe>Tooltip 校准</Button>
              </Tooltip>
              {Array.from({ length: 15 }, (_, index) => (
                <p key={index}>材质层级校准 · {index + 1}</p>
              ))}
            </div>
          </aside>
          <section
            className={shell.main}
            data-main="transcript"
            data-glass-surface="workspace"
            style={{ flex: 1 }}
          >
            <div className={shell.stage}>
              <div className={shell.body} style={{ width: '100%' }}>
                <h1>输入区与菜单材质</h1>
                <p>{result}</p>
                {Array.from({ length: 28 }, (_, index) => (
                  <p key={index}>
                    第 {index + 1} 行：背景文字经过半透明表面时，应能看到柔和的模糊与层级分离。
                  </p>
                ))}
              </div>
              <div className={shell.dockBottom}>
                <AppComposer
                  workspaceId="calibration"
                  sandboxMode="workspace-write"
                  placement="transcript"
                  dispatch={() => setResult('仅本地状态回调')}
                  workspaces={[{ id: 'calibration', name: '校准工作区' }]}
                  onSelectWorkspace={() => undefined}
                  onSend={() => setResult('本地输入回调成功，未发送任务')}
                />
              </div>
            </div>
          </section>
        </div>
      </div>
    </ConfigProvider>
  );
}
startBrowserGlassRuntime();
createRoot(document.getElementById('root') as HTMLElement).render(<Preview />);
