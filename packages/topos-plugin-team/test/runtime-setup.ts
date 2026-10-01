import { registerModelVisibleEvent } from '@topos/core/extension';

import { MEMBER_WAKEUP_EVENT, projectMemberWakeup } from '@/events';

registerModelVisibleEvent(MEMBER_WAKEUP_EVENT, projectMemberWakeup);
