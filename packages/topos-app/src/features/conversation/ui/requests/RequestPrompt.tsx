import { Button } from '@topos/ui/controls.js';
import { useState } from 'react';
import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';
import styles from '@/features/conversation/ui/requests/composer-answer.module.css';

/** 只折叠显示，不摘要、不解析业务字段，完整原文始终保留。 */
export function RequestPrompt(props: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const long = props.text.length > 400 || props.text.split('\n').length > 6;
  return (
    <div data-request-prompt data-answer-prompt data-selectable className={styles.prompt}>
      <h3 className={styles.questionTitle}>请确认</h3>
      <div
        className={long && !expanded ? styles.promptPreview : undefined}
        data-prompt-expanded={!long || expanded}
      >
        <MarkdownBody text={props.text} live={false} plainEmailLinks />
      </div>
      {long ? (
        <Button
          type="text"
          data-prompt-expand
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? '收起全文' : '展开全文'}
        </Button>
      ) : null}
    </div>
  );
}
