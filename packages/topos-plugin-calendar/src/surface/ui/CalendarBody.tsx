import { useMemo, type MouseEvent } from 'react';
import DOMPurify from 'dompurify';
import { useExternalLinkOpener } from '@topos/ui/shared/ui/ExternalLinkProvider.js';
import styles from './calendar-body.module.css';

function cleanBody(html: string): string {
  const body = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [
      'p',
      'div',
      'span',
      'br',
      'strong',
      'b',
      'em',
      'i',
      'u',
      's',
      'a',
      'table',
      'thead',
      'tbody',
      'tfoot',
      'tr',
      'th',
      'td',
      'caption',
      'ul',
      'ol',
      'li',
      'blockquote',
      'pre',
      'h1',
      'h2',
      'h3',
      'h4',
      'hr',
    ],
    ALLOWED_ATTR: ['href', 'title', 'colspan', 'rowspan', 'scope', 'start'],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    ADD_URI_SAFE_ATTR: ['colspan', 'rowspan', 'scope', 'start'],
    ALLOWED_URI_REGEXP: /^(?:https?:\/\/|mailto:)/i,
    RETURN_DOM: true,
  }) as HTMLElement;
  for (const link of body.querySelectorAll('a[href]')) {
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
  }
  return body.textContent?.trim() ? body.innerHTML : '';
}
export function CalendarBody({
  notes,
  notesHtml,
}: {
  notes: string;
  notesHtml?: string | undefined;
}) {
  const open = useExternalLinkOpener();
  const html = useMemo(() => (notesHtml ? cleanBody(notesHtml) : ''), [notesHtml]);
  const followLink = (event: MouseEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.button > 1) {
      return;
    }
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[href]');
    if (link && open) {
      event.preventDefault();
      open(link.href);
    }
  };
  if (html) {
    return (
      <div
        className={styles.rich ?? ''}
        role="region"
        aria-label="会议正文"
        tabIndex={0}
        onClick={followLink}
        onAuxClick={followLink}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }
  return notes ? <p className={styles.plain ?? ''}>{notes}</p> : null;
}
