import { useSyncExternalStore } from 'react';
import { createUiAntdRoot as createRoot } from '@topos/ui-extension/antd';
import type { UiActivation, UiAppearance, UiMount } from '@topos/ui-extension';
import { ThemeCenter } from './ThemeCenter.js';

export const owner = '@topos/plugin-app-theme';
export { presentation } from './presentation.js';
export { connectAppearance as connect } from './sync.js';
export const configurationNamespaces = ['desktop'] as const;
function Center(props: { service: UiAppearance }) {
  const snapshot = useSyncExternalStore(props.service.subscribe, props.service.snapshot);
  return <ThemeCenter service={props.service} snapshot={snapshot} />;
}
const mount: UiMount = (container, _input, context) => {
  const service = context.services.appearance;
  if (service === undefined) {
    throw new Error('当前宿主未提供外观设置服务。');
  }
  const root = createRoot(container, context.services.appearance);
  root.render(<Center service={service} />);
  return { update: () => undefined, dispose: () => root.unmount() };
};
export const activateUi: UiActivation = (registrar) => {
  registrar.register('settings.section', {
    id: `${owner}:appearance`,
    label: '外观',
    description: '主题、字体与界面密度',
    scope: 'root',
    order: -100,
    mount,
  });
};
