import { Alert } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { createUiAntdRoot as createRoot } from '@topos/ui-extension/antd';
import type { UiMount, UiOwnerRegistrar, UiServices } from '@topos/ui-extension';
import { ExpertEditor } from './ExpertEditor.js';
import { createExpertController } from './expert-controller.js';
import { owner } from './projection.js';
import { expertCommands } from './expert-commands.js';

const route = `plugin:${owner}:expert`;
function Editor(props: { services: UiServices; workspaceId?: string | undefined; name: string }) {
  const controller = useMemo(
    () =>
      props.services.control === undefined
        ? undefined
        : createExpertController(props.services.control, props.workspaceId),
    [props.services.control, props.workspaceId],
  );
  const [body, setBody] = useState<string>();
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    setBody(undefined);
    setError('');
    void controller?.read(props.name).then(
      (value) => {
        if (current) {
          setBody(value);
        }
      },
      (failure: unknown) => {
        if (current) {
          setError(String(failure));
        }
      },
    );
    return () => {
      current = false;
    };
  }, [controller, props.name]);
  if (error !== '') {
    return <Alert type="error" title={error} />;
  }
  return body === undefined || controller === undefined ? null : (
    <ExpertEditor
      name={props.name}
      body={body}
      services={props.services}
      onSave={(text) => controller.write(props.name, text)}
      onClose={() => props.services.navigation?.openRoute('connectors')}
    />
  );
}
const mount: UiMount = (container, initial, context) => {
  const root = createRoot(container, context.services.appearance);
  const update = (input: unknown): void => {
    const scope = input as { workspaceId?: string; parameters?: { name?: string } };
    root.render(
      <Editor
        key={scope.parameters?.name}
        services={context.services}
        workspaceId={scope.workspaceId}
        name={scope.parameters?.name ?? ''}
      />,
    );
  };
  update(initial);
  return { update, dispose: () => root.unmount() };
};

export function registerExpertUi(registrar: UiOwnerRegistrar): void {
  registrar.register('composer.plus', {
    id: `${owner}:expert-commands`,
    label: '专家配置',
    placement: 'commands',
    scope: 'session-maybe',
    mount: () => undefined,
    commands: expertCommands,
  });
  registrar.register('panes.route', {
    id: `${owner}:expert`,
    key: route,
    title: '专家配置',
    mount,
  });
  registrar.register('mention.source', {
    id: `${owner}:mention`,
    key: 'expert',
    label: '专家',
    scope: 'session-maybe',
    mount: () => undefined,
    async query(input, context) {
      if (input.workspaceId === undefined || input.workspaceId === '') {
        return [];
      }
      const raw = await context.services.control?.call(`${owner}.expert-list`, {
        workspaceId: input.workspaceId,
      });
      const query = input.query.toLowerCase();
      return (Array.isArray(raw) ? raw : []).flatMap(
        (item: unknown): { id: string; label: string; description?: string }[] => {
          const value = typeof item === 'string' ? { name: item } : item;
          if (
            typeof value !== 'object' ||
            value === null ||
            !('name' in value) ||
            typeof value.name !== 'string' ||
            !value.name.toLowerCase().includes(query)
          ) {
            return [];
          }
          return [
            {
              id: value.name,
              label: value.name,
              ...('description' in value && typeof value.description === 'string'
                ? { description: value.description }
                : {}),
            },
          ];
        },
      );
    },
    open(item, context) {
      context.services.navigation?.openRoute(route, { name: item.id });
    },
  });
}
