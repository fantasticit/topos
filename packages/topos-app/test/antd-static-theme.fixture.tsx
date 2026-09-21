import { Button, ConfigProvider, message as staticMessage, Modal } from 'antd';
import { createRoot } from 'react-dom/client';

import { ArchivedToast, notifyArchived } from '@/features/archived/index.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import { confirmOverlay } from '@/shared/ui/AppOverlay.js';
import { AppStatics, appMessage } from '@/shared/ui/app-statics.js';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-message.css';
import '@/shared/theme/antd-modal.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';
import 'antd/dist/reset.css';

/**
 * **命令式浮层与上下文浮层的对照台。**
 *
 * 左边那一列走应用里真正的出口（`notifyArchived` / `confirmOverlay`），右边那一列
 * 走 antd 的 hook 实例（`message.useMessage` / `Modal.useModal`）——后者按定义吃得到
 * `ConfigProvider`，因此它就是「这一档主题下本该长什么样」的参照值。
 *
 * 判据是**两列量到的值相不相同**，不是某个具体颜色：颜色随主题走，而「同一个提示条
 * 从两条路弹出来长得不一样」在任何主题下都是错的。
 */
const params = new URLSearchParams(location.search);
const scheme = params.get('scheme') === 'light' ? 'light' : 'dark';
document.documentElement.dataset['scheme'] = scheme;

/** 四个 `message.error` 调用点的真实形态：带图标、纯文本。 */
const NOTICE = '无法切换全屏，请使用窗口菜单重试。';

const CONFIRM = {
  title: '删除这条规则',
  content: '删除后不可恢复。',
} as const;

function Fixture() {
  const [messageApi, messageHolder] = staticMessage.useMessage();
  const [modalApi, modalHolder] = Modal.useModal();
  return (
    <ConfigProvider theme={antdTheme(scheme)}>
      {/* 与 `AppProviders` 同一个装配：`AppStatics` 紧贴 `ConfigProvider` 之内。 */}
      <AppStatics>
        {messageHolder}
        {modalHolder}
        <div style={{ display: 'flex', gap: 12, padding: 24 }}>
          <Button
            data-probe="imperative-message"
            onClick={() => {
              notifyArchived(() => undefined);
            }}
          >
            命令式提示
          </Button>
          <Button
            data-probe="context-message"
            onClick={() => {
              void messageApi.open({
                key: 'context',
                icon: null,
                duration: 0,
                content: <ArchivedToast onUndo={() => undefined} onClose={() => undefined} />,
              });
            }}
          >
            上下文提示
          </Button>
          <Button
            data-probe="imperative-error"
            onClick={() => {
              void appMessage().error(NOTICE);
            }}
          >
            命令式报错
          </Button>
          <Button
            data-probe="context-error"
            onClick={() => {
              void messageApi.error(NOTICE);
            }}
          >
            上下文报错
          </Button>
          <Button
            data-probe="imperative-confirm"
            onClick={() => {
              confirmOverlay({ ...CONFIRM });
            }}
          >
            命令式确认
          </Button>
          <Button
            data-probe="context-confirm"
            onClick={() => {
              void modalApi.confirm({
                centered: true,
                okText: '确定',
                cancelText: '取消',
                ...CONFIRM,
              });
            }}
          >
            上下文确认
          </Button>
        </div>
      </AppStatics>
    </ConfigProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);
