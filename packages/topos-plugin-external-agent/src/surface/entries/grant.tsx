/**
 * 这一句交给本机运行时时，输入框底部的授权行（composer-addon 槽、`bottom`、`addressed`）：发给谁、
 * 什么范围、什么时候生效与管多久；展开后可改起始目录，目录经平台写成本插件的提交附注。
 */
import { useEffect, useMemo, useState } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { useGrantCatalog } from './use-grant-catalog.js';
import { useGrantRecovery } from './use-grant-recovery.js';
import { ExternalGrantRow } from '../composer/ExternalGrantRow.js';
import type { ComposerRecipients } from '../composer/recipients.js';
import { SURFACE_IDS } from '../ids.js';
import { annotateProject, useComposerDraft } from '../shared/composer.js';
import { openOwnRoute } from '../shared/navigation.js';
import { reportHeight } from '../shared/platform.js';
import '../shared/composer-band.css';

export function GrantBand(props: {
  readonly client: PluginSurfaceClient;
  readonly root: HTMLElement;
}) {
  const { client } = props;
  const draft = useComposerDraft(client);
  const [project, setProject] = useState('');
  const state = useGrantCatalog(client, draft.recipient?.id);
  const [navigationFailed, setNavigationFailed] = useState(false);
  const recovery = useGrantRecovery(
    client,
    { ...state, problem: navigationFailed ? 'navigation-failed' : state.problem },
    draft.modelMenu,
  );
  // 换了一位收件人（或收件人撤掉了）：目录回到缺省，附注一并清掉。
  const recipientId = draft.recipient?.id;
  useEffect(() => {
    setProject('');
    setNavigationFailed(false);
    annotateProject(client, '');
  }, [client, recipientId]);
  useEffect(() => reportHeight(client, props.root), [client, props.root]);
  const recipients = useMemo<ComposerRecipients>(
    () => ({
      status: state.status,
      problem: navigationFailed ? 'navigation-failed' : state.problem,
      errorCode: state.errorCode,
      onRetry: () => {
        setNavigationFailed(false);
        state.retry();
      },
      options: [],
      project,
      onProjectChange: (next) => {
        setProject(next);
        annotateProject(client, next);
      },
      onOpen: () => undefined,
      onConfigure: () => {
        setNavigationFailed(false);
        void openOwnRoute(client, SURFACE_IDS.runtimes).catch(() => setNavigationFailed(true));
      },
    }),
    [client, project, state.status, state.problem, state.errorCode, state.retry, navigationFailed],
  );
  if (draft.recipient === null) {
    return null;
  }
  return (
    <ExternalGrantRow recipients={recipients} label={draft.recipient.label} recovery={recovery} />
  );
}
