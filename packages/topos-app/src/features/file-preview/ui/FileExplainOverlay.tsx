import { Typography } from 'antd';
import { X } from '@phosphor-icons/react';

import { AppModal } from '@/shared/ui/AppOverlay.js';

import type { FileExplanation } from '../model/index.js';

export type { FileExplanation };

export function FileExplainOverlay(props: { explained: FileExplanation; onClose: () => void }) {
  return (
    <AppModal
      open
      centered
      footer={null}
      width={560}
      closeIcon={
        <span data-close-explain="true">
          <X size={16} />
        </span>
      }
      title={props.explained.name ?? props.explained.id}
      onCancel={props.onClose}
    >
      <div
        data-explain-overlay="true"
        data-explain-id={props.explained.id}
        data-explain-kind={props.explained.kind}
      >
        <Typography.Paragraph>{props.explained.text}</Typography.Paragraph>
      </div>
    </AppModal>
  );
}
