import type { PluginEventPresentation } from '@topos/core';
import {
  artifactGetCommand,
  artifactHeadline,
  excerptLines,
  supersededText,
} from './cli/render.js';

export const ARTIFACT_EVENT_PRESENTATIONS: readonly PluginEventPresentation[] = [
  {
    id: 'artifact.published',
    eventType: 'artifact.published',
    summarize(event) {
      if (event.type !== 'artifact.published') {
        return undefined;
      }
      const artifact = event.artifact;
      const labels = artifact.labels.length === 0 ? '' : ` [${artifact.labels.join(' ')}]`;
      return [
        {
          text: `已产出 ${artifactHeadline(artifact.name, artifact.bytes)} · ${artifact.kind}${labels}`,
          tone: 'success',
        },
        { text: artifactGetCommand(artifact.id) },
        ...excerptLines(artifact.preview?.excerpt, 40).map((text) => ({
          text,
          tone: 'muted' as const,
        })),
      ];
    },
  },
  {
    id: 'artifact.superseded',
    eventType: 'artifact.superseded',
    summarize(event) {
      return event.type === 'artifact.superseded'
        ? [{ text: supersededText(event.id, event.by), tone: 'muted' }]
        : undefined;
    },
  },
];
