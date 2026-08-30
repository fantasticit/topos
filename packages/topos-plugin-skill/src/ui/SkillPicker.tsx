import { Button, Input } from 'antd';
import { Puzzle, Search, Settings2 } from 'lucide-react';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { createUiAntdRoot as createRoot } from '@topos/ui-extension/antd';
import type { UiMount, UiServices } from '@topos/ui-extension';
import { createSkillController } from './skill-controller.js';
import styles from './skill-picker.module.css';

function SkillPicker(props: {
  services: UiServices;
  workspaceId: string;
  close?: (() => void) | undefined;
}) {
  const controller = useMemo(
    () =>
      props.services.control === undefined
        ? undefined
        : createSkillController(props.services.control, props.workspaceId),
    [props.services.control, props.workspaceId],
  );
  if (controller === undefined) {
    return null;
  }
  return <ConnectedPicker {...props} controller={controller} />;
}
function ConnectedPicker(props: {
  services: UiServices;
  controller: ReturnType<typeof createSkillController>;
  close?: (() => void) | undefined;
}) {
  const [query, setQuery] = useState('');
  const snapshot = useSyncExternalStore(props.controller.subscribe, props.controller.snapshot);
  useEffect(() => {
    void props.controller
      .refresh()
      .catch((error: unknown) => props.services.feedback?.error(String(error)));
  }, [props.controller, props.services]);
  const needle = query.toLowerCase();
  const visible = snapshot.skills.filter(
    (skill) =>
      skill.name.toLowerCase().includes(needle) ||
      (skill.description ?? '').toLowerCase().includes(needle),
  );
  return (
    <div className={styles.panel} data-skill-menu="true">
      <Input
        className={styles.search ?? ''}
        prefix={<Search size={14} />}
        value={query}
        data-skill-search="true"
        onChange={(event) => setQuery(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
          }
        }}
      />
      <div className={styles.list}>
        {visible.map((skill) => (
          <Button
            key={skill.name}
            type="text"
            block
            className={styles.row ?? ''}
            data-asset-id={skill.name}
            data-asset-kind="skill"
            onClick={() => {
              props.services.navigation?.insertReference?.({
                kind: 'skill',
                id: skill.name,
                label: skill.name,
              });
              props.close?.();
            }}
          >
            <span className={styles.avatar} aria-hidden>
              <Puzzle size={15} />
            </span>
            <span className={styles.copy}>
              <span className={styles.name} data-skill-name={skill.name}>
                {skill.name}
              </span>
              {skill.description === undefined ? null : (
                <span className={styles.summary} data-skill-summary="true">
                  {skill.description}
                </span>
              )}
            </span>
            <span className={styles.kind}>技能</span>
          </Button>
        ))}
      </div>
      <div className={styles.footer}>
        <Button
          type="text"
          data-skill-manage="true"
          icon={<Settings2 size={14} />}
          onClick={() => {
            props.services.navigation?.openRoute('connectors');
            props.close?.();
          }}
        >
          管理技能
        </Button>
      </div>
    </div>
  );
}

export const mountSkillPicker: UiMount = (container, initial, context) => {
  const root = createRoot(container, context.services.appearance);
  const update = (input: unknown): void => {
    const scope = (input ?? {}) as { workspaceId?: string; close?: () => void };
    root.render(
      <SkillPicker
        services={context.services}
        workspaceId={scope.workspaceId ?? ''}
        close={scope.close}
      />,
    );
  };
  update(initial);
  return { update, dispose: () => root.unmount() };
};
