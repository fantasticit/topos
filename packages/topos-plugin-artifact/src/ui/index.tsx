import { createUiAntdRoot as createRoot } from '@topos/ui-extension/antd';
import { Library } from 'lucide-react';
import type { UiMount, UiOwnerRegistrar } from '@topos/ui-extension';

import { ARTIFACT_UI_OWNER } from './library-control.js';
import { LibraryRoute } from './LibraryRoute.js';
import { projectArtifact } from './artifact-projection.js';
import { TranscriptArtifacts } from './TranscriptArtifacts.js';
import { turnInputOf } from './transcript-items.js';
import { openFile, queryFiles } from './file-mentions.js';
export { presentation } from './presentation.js';

export const owner = ARTIFACT_UI_OWNER;
export const route = `plugin:${owner}:library`;
const mount: UiMount = (container, input, context) => {
  const root = createRoot(container, context.services.appearance);
  const update = (next: unknown) =>
    root.render(<LibraryRoute services={context.services} input={next} />);
  update(input);
  return { update, dispose: () => root.unmount() };
};
const mountIcon: UiMount = (container, _input, context) => {
  const root = createRoot(container, context.services.appearance);
  root.render(<Library size={17} aria-hidden />);
  return () => root.unmount();
};

export function activateUi(registrar: UiOwnerRegistrar): void {
  registrar.register('mention.source', {
    id: `${owner}:files`,
    key: 'file',
    label: '文件',
    query: queryFiles,
    open: openFile,
    mount: () => undefined,
  });
  registrar.register('transcript.row', {
    id: `${owner}:published`,
    key: 'artifact.published',
    scope: 'session',
    project: projectArtifact,
    mount: () => undefined,
  });
  registrar.register('transcript.turnTail', {
    id: `${owner}:turn-files`,
    scope: 'session',
    mount: (container, input, context) => {
      const root = createRoot(container, context.services.appearance);
      const update = (next: unknown) =>
        root.render(<TranscriptArtifacts input={turnInputOf(next)} services={context.services} />);
      update(input);
      return { update, dispose: () => root.unmount() };
    },
  });
  registrar.register('panes.route', {
    id: `${owner}:library`,
    key: route,
    title: '资料库',
    scope: 'root',
    mount,
  });
  registrar.register('nav.item', {
    id: `${owner}:nav`,
    label: '资料库',
    route,
    order: 20,
    scope: 'root',
    mountIcon,
    mount,
  });
}
