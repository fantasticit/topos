import { registerModelVisibleEvent } from '@topos/core/extension';

import { SUBAGENT_REPORT_EVENT, projectSubagentReport } from '@/events';

registerModelVisibleEvent(SUBAGENT_REPORT_EVENT, projectSubagentReport);
