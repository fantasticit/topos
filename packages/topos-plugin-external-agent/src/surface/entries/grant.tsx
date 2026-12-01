/**
 * 输入框底部的恢复行（composer-addon 槽、`bottom`、`addressed`；P1-f）：**跟随引擎选择**——选中的
 * （或这条会话绑定的）是本插件的引擎行时，按这款引擎已落盘的检查结论给出 P0-A 的恢复提示与动作；
 * 就绪时一行都不画。恢复态期间请平台暂停发送（草稿保留），离开恢复态即放开。
 *
 * 这款引擎还没有任何结论时自动检测一次（不弹授权，只读已有授权下的检查结果），之后只在用户点
 * 「重新检测」等动作时再查。`@` 收件人已删（D01），不再触发这一行。
 */
import { useEffect, useRef, useState } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { useGrantCatalog } from './use-grant-catalog.js';
import { useGrantRecovery, type GrantRecovery } from './use-grant-recovery.js';
import { GrantRecoveryRow } from '../composer/GrantRecoveryRow.js';
import { createExternalAgentPort } from '../data/port.js';
import { SURFACE_IDS } from '../ids.js';
import { holdSend, useComposerDraft } from '../shared/composer.js';
import { openOwnRoute } from '../shared/navigation.js';
import { reportHeight } from '../shared/platform.js';
import '../shared/composer-band.css';

/** 设置入口打不开时沿用既有那句话，挂在恢复行的补充说明里。 */
const NAVIGATION_FAILED = '设置入口暂不可用，请重新读取后再次打开。';

/** 还没有结论的引擎自动检测一次（每块界面每款引擎至多一次），查完重读结论。 */
function useFirstCheck(
  client: PluginSurfaceClient,
  state: ReturnType<typeof useGrantCatalog>,
): void {
  const checked = useRef(new Set<string>());
  const id = state.profile?.id;
  const pending = state.status === 'ready' && id !== undefined && state.check === undefined;
  const { retry } = state;
  useEffect(() => {
    if (!pending || id === undefined || checked.current.has(id)) {
      return;
    }
    checked.current.add(id);
    void createExternalAgentPort(client)
      .check(id)
      .catch(() => undefined)
      .finally(retry);
  }, [client, pending, id, retry]);
}

function withNavigation(recovery: GrantRecovery | undefined, failed: boolean) {
  return recovery === undefined || !failed ? recovery : { ...recovery, detail: NAVIGATION_FAILED };
}

export function GrantBand(props: {
  readonly client: PluginSurfaceClient;
  readonly root: HTMLElement;
}) {
  const { client } = props;
  const draft = useComposerDraft(client);
  const state = useGrantCatalog(client, draft.engine?.engineId);
  useFirstCheck(client, state);
  const [navigationFailed, setNavigationFailed] = useState(false);
  const recovery = withNavigation(
    useGrantRecovery(client, state, draft.modelMenu),
    navigationFailed,
  );
  const visible = draft.engine !== null && recovery !== undefined;
  useEffect(() => holdSend(client, visible), [client, visible]);
  useEffect(() => () => holdSend(client, false), [client]);
  useEffect(() => reportHeight(client, props.root), [client, props.root]);
  if (draft.engine === null || recovery === undefined) {
    return null;
  }
  return (
    <GrantRecoveryRow
      recovery={recovery}
      onConfigure={() => {
        setNavigationFailed(false);
        void openOwnRoute(client, SURFACE_IDS.runtimes).catch(() => setNavigationFailed(true));
      }}
    />
  );
}
