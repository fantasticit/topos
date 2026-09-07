import type { SessionContext } from '@topos/core';

import type { ToposHost } from './host.js';
import type { RunSubmit } from './types.js';

export function runApprovalPolicy(
  host: ToposHost,
  workspace: { readonly workspaceId: string },
  session: SessionContext,
  submit: RunSubmit,
) {
  return host.security.policyFor({
    workspaceId: workspace.workspaceId,
    session: session.log,
    unattended: submit.preapproval !== undefined,
    ...(submit.preapproval === undefined ? {} : { preapproval: submit.preapproval }),
  });
}
