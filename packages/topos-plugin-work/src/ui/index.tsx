import { createUiAntdRoot as createRoot } from '@topos/ui-extension/antd';
import type { UiMount, UiOwnerRegistrar } from '@topos/ui-extension';
import { TaskListCard } from './TaskListCard.js';
import { ActivityPanel, type ActivityPanelInput } from './ActivityPanel.js';
import { owner, projectWork, type TaskView } from './projection.js';

export { owner } from './projection.js';
export type { TaskView } from './projection.js';
export { ProcessShell } from './ProcessShell.js';
export { ActiveDock } from './ActiveDock.js';
export { activeDockViewOf } from './active-dock.js';
export { ActivityPanel } from './ActivityPanel.js';
export { default as processStyles } from './process-card.module.css';
export { InlineText } from './InlineText.js';
export { processState, isDoneStatus } from './view-helpers.js';
export { taskToneOf, assigneeToneOf } from './view-helpers.js';
export { presentation } from './presentation.js';

function rowsOf(input: unknown): TaskView[] {
  const value = input as {
    rows?: readonly { extensionData?: unknown }[];
    row?: { extensionData?: unknown };
  };
  return (value.rows ?? (value.row === undefined ? [] : [value.row])).flatMap((row) => {
    const task = row.extensionData as TaskView | undefined;
    return task !== undefined && typeof task.workId === 'string' ? [task] : [];
  });
}

const mountTasks: UiMount = (container, input, context) => {
  const root = createRoot(container, context.services.appearance);
  const update = (input: unknown) =>
    root.render(<TaskListCard rows={rowsOf(input)} services={context.services} />);
  update(input);
  return { update, dispose: () => root.unmount() };
};

export function activateUi(registrar: UiOwnerRegistrar): void {
  registrar.register('transcript.aside', {
    id: `${owner}:activity`,
    scope: 'session',
    mount(container, input, context) {
      const root = createRoot(container, context.services.appearance);
      const update = (value: unknown) =>
        root.render(
          <ActivityPanel {...(value as ActivityPanelInput)} services={context.services} />,
        );
      update(input);
      return { update, dispose: () => root.unmount() };
    },
  });
  for (const key of ['work.delta', 'work.focus']) {
    registrar.register('transcript.row', {
      id: `${owner}:${key}`,
      key,
      project: projectWork,
      mount: mountTasks,
    });
  }
}

export { TaskListCard } from './TaskListCard.js';
