import { createPortal } from 'react-dom';
import { createContext, useContext, type ReactNode } from 'react';
import { defineSettingsPages } from './settings-registry.js';
import { SettingsShell } from './SettingsShell.js';

const Content = createContext<ReactNode>(null);
function PluginOptions() {
  return useContext(Content);
}
const PAGES = defineSettingsPages([
  {
    id: 'plugin-options',
    title: '插件设置',
    description: '模型配置与插件提供的设置',
    group: 'model',
    component: PluginOptions,
  },
]);

/** 只注册平台承载页；插件内容仍由清单声明及公开界面契约提供。 */
export function PluginSettingsShell(props: {
  readonly title: string;
  readonly visible: boolean;
  readonly onBack: (() => void) | undefined;
  readonly children: ReactNode;
}) {
  return createPortal(
    <Content.Provider value={props.children}>
      <SettingsShell
        open={props.visible}
        tab="plugin-options"
        nav={[
          {
            id: 'model',
            title: '模型与能力',
            items: [
              {
                key: 'plugin-options',
                title: props.title,
                description: '配置此插件的模型与公开设置',
              },
            ],
          },
        ]}
        pages={PAGES}
        onPick={() => undefined}
        onClose={() => props.onBack?.()}
        retained={null}
        renderPage={() => null}
      />
    </Content.Provider>,
    document.body,
  );
}
