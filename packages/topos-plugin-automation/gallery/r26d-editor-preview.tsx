import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import { AutomationEditorDialog } from '../src/surface/ui/AutomationEditorDialog.js';
import { emptyAutomationDraft } from '../src/surface/model/automation-draft.js';
import '@topos/ui/shared/theme/tokens.css';
import '@topos/ui/shared/theme/design-language.css';

/** 真实表单的只读运行夹具；不会创建任务。 */
const scheme = new URLSearchParams(location.search).get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset.scheme = scheme;
function Preview() {
  const [draft, onChange] = useState(emptyAutomationDraft('UTC'));
  return (
    <AutomationEditorDialog
      editing={{
        draft,
        onChange,
        existing: false,
        saved: false,
        onClose: () => undefined,
        onSubmit: async () => null,
      }}
      error=""
      context={{
        models: [],
        workspaces: [],
        skills: [],
        summons: [],
        onConfigureModel: () => undefined,
        onManageSkills: () => undefined,
      }}
    />
  );
}
createRoot(document.getElementById('root')!).render(
  <SurfaceConfigProvider scheme={scheme} button={{ autoInsertSpace: false }}>
    <Preview />
  </SurfaceConfigProvider>,
);
