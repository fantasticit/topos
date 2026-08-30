import { Button } from 'antd';
import { Wrench } from 'lucide-react';
import { createUiAntdRoot as createRoot } from '@topos/ui-extension/antd';
import type { UiMount } from '@topos/ui-extension';

export const PLUGIN_DEV_SKILL = 'create-topos-plugin';
export const mountDevelopPlugin: UiMount = (container, _input, context) => {
  const navigation = context.services.navigation;
  if (navigation?.insertReference === undefined) {
    return;
  }
  const root = createRoot(container, context.services.appearance);
  root.render(
    <Button
      size="small"
      icon={<Wrench size={14} />}
      data-plugin-develop="true"
      onClick={() =>
        navigation.insertReference?.({
          kind: 'skill',
          id: PLUGIN_DEV_SKILL,
          label: PLUGIN_DEV_SKILL,
        })
      }
    >
      开发插件
    </Button>,
  );
  return { update: () => undefined, dispose: () => root.unmount() };
};
