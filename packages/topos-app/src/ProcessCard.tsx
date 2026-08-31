import type { ReactNode } from 'react';

import { AgentIcon } from './AgentIcon.js';
import { firstNonEmpty, processIdentityOf, processTitle } from './agent-identity.js';
import { MarkdownBody } from './MarkdownBody.js';
import { ProcessShell } from './ProcessShell.js';
import { defaultOpenOf, processState, toolDetailKindOf } from './process-names.js';
import { formatBytes, type GuiRow } from './transcript-model.js';
import styles from './process-card.module.css';

export function ProcessCard(props: { row: GuiRow; children?: ReactNode }) {
  const row = props.row;
  const title = processTitle(row);
  const summary = row.summary;

  return (
    <ProcessShell
      defaultOpen={defaultOpenOf(row)}
      title={title}
      icon={processIcon(row)}
      {...(summary === undefined ? {} : { summary })}
      {...(row.status === undefined ? {} : { state: processState(row.status) })}
      pinned={props.children}
      expandable={hasDetail(row)}
      attrs={{
        'data-row': row.kind,
        // 色调只出档位名，色值在 tokens.css 里按亮暗两套定义。
        'data-tone': processIdentityOf(row).tone,
        'data-call-id': row.callId,
        'data-frozen': String(row.frozen),
        'data-preview': row.preview,
        'data-status': row.status,
      }}
    >
      <ProcessDetail row={row} />
    </ProcessShell>
  );
}

function processIcon(row: GuiRow): ReactNode {
  return <AgentIcon icon={processIdentityOf(row).icon} />;
}

function hasDetail(row: GuiRow): boolean {
  // 原因那一块也是内容。不算进来的话，一次只有原因、没有输出的失败会被判成"没东西
  // 可展开"，`ProcessShell` 于是连折叠区都不渲染——原因写到了行上，还是上不了屏。

  const body = detailBody(row);
  if (body === '' && row.argBytes !== undefined) {
    return true;
  }

  return body !== '' && body !== processTitle(row) && body !== row.summary;
}

function ProcessDetail(props: { row: GuiRow }): ReactNode {
  const row = props.row;
  const body = detailBody(row);

  if (body === '' && row.argBytes !== undefined) {
    return (
      <div className={styles.detailBody} data-process-detail="plain">
        {`接收入参 ${formatBytes(row.argBytes)}`}
      </div>
    );
  }
  if (body === '' || body === processTitle(row)) {
    return null;
  }

  const args = (row.preview ?? '') === '' && (row.argsText ?? '') !== '';
  if (args || row.detailKind === 'plain' || toolDetailKindOf(row.name) === 'plain') {
    // 桌面壳整页禁选，这里常是工具入参 / 原始输出（路径、报错），一样得抄得走。
    return (
      <div className={styles.detailBody} data-process-detail="plain" data-selectable>
        {body}
      </div>
    );
  }
  const live = !row.frozen;
  return (
    <div
      className={styles.detailBody}
      data-process-detail="markdown"
      data-md="true"
      data-selectable
    >
      <MarkdownBody text={body} live={live} />
    </div>
  );
}

function detailBody(row: GuiRow): string {
  if (row.kind === 'tool') {
    return row.preview === undefined || row.preview === '' ? (row.argsText ?? '') : row.preview;
  }
  if (row.kind === 'think') {
    return firstNonEmpty(row.text, row.preview);
  }
  return '';
}

export { processState };
