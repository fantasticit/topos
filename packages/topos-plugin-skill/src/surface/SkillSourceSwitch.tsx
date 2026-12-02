import { useEffect, useState } from 'react';
import { ChoiceStrip, SelectField } from '@topos/ui/v6.js';
import type { LibraryCall, LibraryItem } from './library-client.js';

export function SkillSourceSwitch(props: {
  readonly item: LibraryItem;
  readonly call: LibraryCall;
  readonly workspaceId: string;
  readonly onSelect: (item: LibraryItem) => void;
}) {
  const [copies, setCopies] = useState<readonly LibraryItem[]>([]);
  const [selected, setSelected] = useState('');
  const source = props.item.resource.kind === 'catalog' ? props.item : props.item.source;
  useEffect(() => {
    let active = true;
    if (source === undefined || source.resource.kind !== 'catalog') {
      return;
    }
    const ref = source.resource;
    void Promise.all(
      ['user', 'workspace'].map((scope) =>
        props.call<{ items: readonly LibraryItem[] }>('skill.local.list', {
          scope,
          workspaceId: props.workspaceId,
        }),
      ),
    )
      .then((replies) => {
        if (!active) {
          return;
        }
        const matching = replies
          .flatMap((reply) => reply.items)
          .filter(
            (one) =>
              one.source?.resource.sourceId === ref.sourceId &&
              one.source.resource.digest === ref.digest,
          );
        const all = [
          ...new Map(matching.map((one) => [JSON.stringify(one.resource), one])).values(),
        ];
        setCopies(all);
        setSelected(JSON.stringify(all[0]?.resource) ?? '');
      })
      .catch(() => {
        if (active) {
          setCopies([]);
        }
      });
    return () => {
      active = false;
    };
  }, [props.call, props.workspaceId, source]);
  if (source === undefined || (copies.length === 0 && props.item.resource.kind === 'catalog')) {
    return null;
  }
  const local = copies.find((one) => JSON.stringify(one.resource) === selected);
  return (
    <div className="skill-source-switch">
      <ChoiceStrip
        label="技能版本来源"
        value={props.item.resource.kind === 'catalog' ? 'public' : 'local'}
        items={[
          { id: 'public', label: '公开来源' },
          {
            id: 'local',
            label: '本地副本',
            disabled: local === undefined && props.item.resource.kind === 'catalog',
          },
        ]}
        onChange={(value) => {
          if (value === 'public') {
            props.onSelect(source);
          } else if (local !== undefined) {
            props.onSelect(local);
          }
        }}
      />
      {copies.length > 1 ? (
        <SelectField
          label="本地副本"
          value={selected}
          onChange={(event) => setSelected(event.target.value)}
        >
          {copies.map((one) => (
            <option key={JSON.stringify(one.resource)} value={JSON.stringify(one.resource)}>
              {one.displayName} ·{' '}
              {one.resource.kind === 'local' && one.resource.origin === 'workspace'
                ? '当前工作区'
                : '当前用户'}
            </option>
          ))}
        </SelectField>
      ) : null}
    </div>
  );
}
