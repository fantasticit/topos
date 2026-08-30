import type { UiRowProjector } from '@topos/ui-extension';

import { ARTIFACT_UI_OWNER } from './library-control.js';

export const projectArtifact: UiRowProjector = (event) => {
  const artifact = event.artifact;
  if (
    typeof artifact !== 'object' ||
    artifact === null ||
    !('id' in artifact) ||
    typeof artifact.id !== 'string' ||
    artifact.id === ''
  ) {
    return [];
  }
  const name =
    'name' in artifact && typeof artifact.name === 'string' ? artifact.name : artifact.id;
  return [
    {
      op: 'upsert',
      row: {
        id: `${ARTIFACT_UI_OWNER}:${artifact.id}`,
        kind: 'extension',
        text: name,
        payload: artifact,
        placement: 'turnTail',
      },
    },
  ];
};
