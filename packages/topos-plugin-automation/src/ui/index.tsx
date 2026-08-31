import { createUiAntdRoot as createRoot } from '@topos/ui-extension/antd';
import type { Root } from 'react-dom/client';
import { useState } from 'react';
import type { UiOwnerRegistrar, UiMount, UiServices } from '@topos/ui-extension';

import { AutomationPane } from './AutomationPane.js';
import { emptyAutomation, type AutomationSnapshot } from './automation-view.js';
import { useAutomation } from './use-automation.js';
import type { AutomationLiveAction } from './contracts.js';
import { AUTOMATION_UI_OWNER, AUTOMATION_UI_ROUTE } from './identity.js';
import { useUiAssets, useUiCatalog } from './use-ui-catalog.js';
import { TextEditorContext } from './TextEditor.js';

export {
  AUTOMATION_UI_OWNER,
  AUTOMATION_UI_OWNER as owner,
  AUTOMATION_UI_ROUTE,
} from './identity.js';
export { presentation } from './presentation.js';

function AutomationPluginPane(props: { readonly services: UiServices }) {
  const [snapshot, setSnapshot] = useState<AutomationSnapshot>(emptyAutomation());
  const catalog = useUiCatalog(props.services.catalog);
  const dispatch = (action: AutomationLiveAction): void => {
    if (action.type === 'hydrate') {
      setSnapshot(action.automation);
    }
  };
  const automation = useAutomation(
    props.services.control,
    AUTOMATION_UI_ROUTE,
    snapshot,
    dispatch,
    catalog.capabilities,
  );
  const workspaceId = automation.editing?.draft.workspaceId || catalog.workspaces[0]?.id || '';
  const assets = useUiAssets(props.services.catalog, workspaceId);
  const catalogError = catalog.error || assets.error;
  return (
    <TextEditorContext.Provider value={props.services.textEditor}>
      {catalogError === '' ? null : (
        <div role="alert" data-automation-catalog-error="true">
          无法读取可用配置目录。{catalogError} 请重新打开此页面后重试。
        </div>
      )}
      <AutomationPane
        automation={automation}
        editor={{
          workspaces: catalog.workspaces,
          models: catalog.models,
          skills: assets.skills,
          summons: assets.summons,
          onConfigureModel: () => props.services.navigation?.openSettings(),
          onManageSkills: () => props.services.navigation?.openRoute('connectors'),
        }}
      />
    </TextEditorContext.Provider>
  );
}

const mountAutomation: UiMount = (container, _input, context) => {
  const root: Root = createRoot(container, context.services.appearance);
  root.render(<AutomationPluginPane services={context.services} />);
  return { update: () => undefined, dispose: () => root.unmount() };
};

/** 官方定时任务插件的完整 App 贡献；宿主只负责通用 registry 激活。 */
export function activateUi(registrar: UiOwnerRegistrar): void {
  registrar.register('nav.item', {
    id: `${AUTOMATION_UI_OWNER}:nav`,
    label: '定时任务',
    route: AUTOMATION_UI_ROUTE,
    icon: 'calendar-clock',
    order: 40,
    scope: 'root',
    mount: () => undefined,
  });
  registrar.register('panes.route', {
    id: `${AUTOMATION_UI_OWNER}:route`,
    key: AUTOMATION_UI_ROUTE,
    title: '定时任务',
    scope: 'root',
    mount: mountAutomation,
  });
}

export * from './automation-commands.js';
export * from './automation-draft.js';
export * from './automation-time.js';
