import type { UiServices } from '@topos/ui-extension';
import { Button } from 'antd';
import { ProcessShell, processState, processStyles } from '@topos/plugin-work/ui';
import { PluginAvatar as AgentAvatar } from './PluginServices.js';
import { expertIdentityOf } from './agent-identity.js';
import { Markdown } from './Markdown.js';
import type { ExecutionView } from './projection.js';

export function ExecutionCard(props: { row: ExecutionView; services: UiServices }) {
  const row = props.row;
  const identity = expertIdentityOf(row.name ?? '');
  const title = identity.label || row.preview || '子代理';
  const summary = row.preview.trim().split('\n')[0]?.slice(0, 80);
  const hasReason = row.reason !== undefined && row.reason !== '';
  const hasBody = row.preview !== '' && row.preview !== title && row.preview !== summary;
  return (
    <ProcessShell
      defaultOpen={hasReason || !row.frozen}
      title={title}
      icon={<AgentAvatar agent={row.name} icon={identity.icon} />}
      tag={title === '子代理' ? undefined : '子代理'}
      summary={summary}
      state={row.status === undefined ? undefined : processState(row.status)}
      expandable={hasReason || hasBody || row.locator !== undefined}
      attrs={{
        'data-row': 'subagent',
        'data-tone': identity.tone,
        'data-frozen': String(row.frozen),
        'data-preview': row.preview,
        'data-status': row.status,
        'data-parent': row.parentId,
        'data-locator': row.locator,
        'data-fail-reason': row.reason,
        'data-dock-target': row.id,
      }}
    >
      {hasReason ? (
        <div className={processStyles.detailBody} data-process-detail="reason" data-selectable>
          {row.reason}
        </div>
      ) : null}
      {hasBody ? (
        <div className={processStyles.detailBody} data-process-detail="markdown">
          <Markdown text={row.preview} service={props.services.markdown} />
        </div>
      ) : null}
      {row.locator === undefined ? null : (
        <Button
          type="link"
          size="small"
          className={processStyles.open ?? ''}
          data-open-library=""
          onClick={() => {
            void Promise.resolve(
              props.services.navigation?.openReference?.('file', {
                id: row.locator!,
                label: row.workTitle ?? row.preview,
              }),
            ).catch((error: unknown) => props.services.feedback?.error(String(error)));
          }}
        >
          在资料库打开
        </Button>
      )}
    </ProcessShell>
  );
}
