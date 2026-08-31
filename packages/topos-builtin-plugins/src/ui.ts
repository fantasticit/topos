import type { UiModule } from '@topos/ui-extension';
import * as genuiUi from '@topos/plugin-genui/ui';
import * as contextUi from '@topos/plugin-context/ui';
import * as wikiUi from '@topos/plugin-wiki/ui';
import * as imageUnderstandingUi from '@topos/plugin-image-understanding/ui';
import * as imageGenerationUi from '@topos/plugin-image-generation/ui';
import * as memoryUi from '@topos/plugin-memory/ui';
import * as mcpUi from '@topos/plugin-mcp/ui';
import * as themeUi from '@topos/plugin-app-theme/ui';
import * as skillUi from '@topos/plugin-skill/ui';
import * as artifactUi from '@topos/plugin-artifact/ui';
import * as workUi from '@topos/plugin-work/ui';
import * as subagentUi from '@topos/plugin-subagent/ui';
import * as teamUi from '@topos/plugin-team/ui';
import * as workflowUi from '@topos/plugin-workflow/ui';
import {
  activateUi as activateAutomationUi,
  AUTOMATION_UI_OWNER,
  presentation as automationPresentation,
} from '@topos/plugin-automation/ui';

/** 官方插件的 UI 聚合目录；App 只遍历此表，不按插件名称接线。 */
export const BUILTIN_UI_MODULES: readonly UiModule[] = Object.freeze([
  genuiUi,
  {
    owner: AUTOMATION_UI_OWNER,
    activateUi: activateAutomationUi,
    presentation: automationPresentation,
  },
  contextUi,
  wikiUi,
  imageUnderstandingUi,
  imageGenerationUi,
  memoryUi,
  mcpUi,
  themeUi,
  skillUi,
  artifactUi,
  workUi,
  subagentUi,
  teamUi,
  workflowUi,
]);
