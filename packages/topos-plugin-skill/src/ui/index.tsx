import { registerStatistics } from './statistics.js';
import { createUiAntdRoot as createRoot } from '@topos/ui-extension/antd';
import { parseLegacySkillReference } from './legacy-reference.js';
import { Puzzle } from 'lucide-react';
import type { UiActivation, UiMount } from '@topos/ui-extension';
import { SkillPane } from './SkillPane.js';
import { mountSkillPicker } from './SkillPicker.js';
export { presentation } from './presentation.js';
import { mountDevelopPlugin } from './DevelopPluginAction.js';
export { owner } from './skill-controller.js';
import { owner, createSkillController } from './skill-controller.js';
const mount: UiMount = (container, input, context) => {
  const root = createRoot(container, context.services.appearance);
  const update = (input: unknown): void => {
    const workspaceId =
      typeof input === 'object' &&
      input !== null &&
      'workspaceId' in input &&
      typeof input.workspaceId === 'string'
        ? input.workspaceId
        : '';
    root.render(<SkillPane services={context.services} workspaceId={workspaceId} />);
  };
  update(input);
  return { update, dispose: () => root.unmount() };
};
const mountIcon: UiMount = (container, _input, context) => {
  const root = createRoot(container, context.services.appearance);
  root.render(<Puzzle size={14} />);
  return { update: () => undefined, dispose: () => root.unmount() };
};
export const activateUi: UiActivation = (registrar) => {
  registerStatistics(registrar);
  registrar.register('composer.plus', {
    id: `${owner}:picker`,
    label: '技能',
    order: -100,
    scope: 'session-maybe',
    mount: mountSkillPicker,
    mountIcon,
    async commands(input, context) {
      if (context.services.control === undefined) {
        return [];
      }
      const controller = createSkillController(context.services.control, input.workspaceId ?? '');
      await controller.refresh();
      const query = input.query.toLowerCase();
      return controller
        .snapshot()
        .skills.filter(
          (skill) =>
            skill.name.toLowerCase().includes(query) ||
            (skill.description ?? '').toLowerCase().includes(query),
        )
        .map((skill) => ({
          id: skill.name,
          label: skill.name,
          description: skill.description,
          mountIcon,
          execute(current) {
            current.services.navigation?.insertReference?.({
              kind: 'skill',
              id: skill.name,
              label: skill.name,
            });
          },
        }));
    },
  });
  registrar.register('panes.action', {
    id: `${owner}:develop`,
    target: 'plugins',
    scope: 'root',
    mount: mountDevelopPlugin,
  });
  registrar.register('mention.source', {
    id: `${owner}:mention`,
    key: 'skill',
    parseLegacy: parseLegacySkillReference,
    label: '技能',
    scope: 'session-maybe',
    mount: () => undefined,
    async query(input, context) {
      const raw = await context.services.control?.call(
        `${owner}.list`,
        input.workspaceId === undefined ? {} : { workspaceId: input.workspaceId },
      );
      if (!Array.isArray(raw)) {
        return [];
      }
      const query = input.query.toLowerCase();
      return raw
        .filter(
          (item: unknown): item is { name: string; description?: string } =>
            typeof item === 'object' &&
            item !== null &&
            'name' in item &&
            typeof item.name === 'string',
        )
        .filter(
          (item) =>
            item.name.toLowerCase().includes(query) ||
            (item.description ?? '').toLowerCase().includes(query),
        )
        .map((item) => ({
          id: item.name,
          label: item.name,
          ...(item.description === undefined ? {} : { description: item.description }),
        }));
    },
  });
  registrar.register('panes.tab', {
    id: `${owner}:skills`,
    label: '技能',
    scope: 'root',
    order: -100,
    mount,
    mountIcon,
  });
};

export { PLUGIN_DEV_SKILL } from './DevelopPluginAction.js';
export { SkillCatalog } from './SkillPane.js';
