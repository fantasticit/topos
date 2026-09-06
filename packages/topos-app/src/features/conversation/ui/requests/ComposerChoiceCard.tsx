import { Button, Input } from 'antd';
import { ArrowRight, ArrowUp, ChevronLeft, ChevronRight, Pencil, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { answerEnterIntent } from '@/features/conversation/model/requests/composer-answer-key.js';
import type { AnswerAction } from '@/features/conversation/model/requests/pending-request.js';
import { insertAnswerLineBreak } from '@/features/conversation/ui/requests/answer-line-break.js';
import styles from '@/features/conversation/ui/requests/composer-answer.module.css';
import {
  DEFAULT_COMPOSER_SEND_SHORTCUT,
  type ComposerSendShortcut,
} from '@/features/preferences/model/index.js';
import { cx } from '@/shared/lib/cx.js';
import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';

/** 一页摆几个选项。多了就翻页——一屏塞满二十行按钮，等于什么都没摆。 */
const PAGE_SIZE = 5;

interface Choice {
  readonly id: string;
  readonly label: string;
}

/**
 * 选择题的作答卡片。
 *
 * 此前是一排平铺的按钮，宽窄由文字长短决定，看不出先后、也没法用键盘走。
 * 现在是**编号列表**：上下键挪、回车提交、`Esc` 取消，最后一行留给「其他补充」——
 * 选项列不全时用户还得说得出话。
 *
 * 卡片一出现就抢焦点：模型刚问了一句，键盘该已经落在这上面，而不是等用户去摸鼠标。
 */
export function ComposerChoiceCard(props: {
  pendingId: string;
  prompt: string;
  choices: readonly Choice[];
  multiple?: boolean;
  sendShortcut?: ComposerSendShortcut;
  onAction: (action: AnswerAction) => void;
}) {
  const sendShortcut = props.sendShortcut ?? DEFAULT_COMPOSER_SEND_SHORTCUT;
  const [active, setActive] = useState(0);
  const [draft, setDraft] = useState('');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setActive(0);
    setDraft('');
    setSelected(new Set());
    root.current?.focus();
  }, [props.pendingId]);
  const pages = Math.max(1, Math.ceil(props.choices.length / PAGE_SIZE));
  const page = Math.min(Math.floor(active / PAGE_SIZE), pages - 1);
  const shown = props.choices.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);
  const pick = (choice: Choice) => {
    if (props.multiple === true) {
      setSelected((current) => toggled(current, choice.id));
      return;
    }
    props.onAction({ kind: 'choice', choiceId: choice.id, value: choice.label });
  };
  const submit = () => {
    if (props.multiple === true) {
      const chosen = props.choices.filter((choice) => selected.has(choice.id));
      props.onAction({
        kind: 'choices',
        choiceIds: chosen.map((choice) => choice.id),
        value: chosen.map((choice) => choice.label).join('、'),
      });
      return;
    }
    const text = draft.trim();
    if (text !== '') {
      props.onAction({ kind: 'text', value: text });
      return;
    }
    const choice = props.choices[active];
    if (choice !== undefined) {
      pick(choice);
    }
  };
  return (
    <div
      ref={root}
      tabIndex={-1}
      className={styles.card}
      data-answer-card={props.pendingId}
      onKeyDown={(event) => {
        const field = event.target instanceof HTMLTextAreaElement ? event.target : undefined;
        if (event.key === 'Escape') {
          event.preventDefault();
          props.onAction({ kind: 'cancel' });
          return;
        }
        if (field !== undefined) {
          const intent = answerEnterIntent(sendShortcut, event.nativeEvent);
          if (intent === 'native') {
            return;
          }
          event.preventDefault();
          if (intent === 'line-break') {
            setDraft(insertAnswerLineBreak(field));
            return;
          }
          submit();
          return;
        }
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault();
          submit();
          return;
        }
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
          return;
        }
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setActive((current) =>
          Math.min(Math.max(current + step, 0), Math.max(props.choices.length - 1, 0)),
        );
      }}
    >
      <header className={styles.cardHead}>
        <div
          className={styles.pager}
          data-answer-pager=""
          data-answer-page-index={String(page + 1)}
          data-answer-page-count={String(pages)}
        >
          <Button
            type="text"
            htmlType="button"
            className={styles.pagerStep ?? ''}
            data-answer-page="prev"
            aria-label="上一页"
            disabled={page === 0}
            icon={<ChevronLeft size={14} />}
            onClick={() => {
              setActive((page - 1) * PAGE_SIZE);
            }}
          />
          <span className={styles.pagerAt}>
            {page + 1}/{pages}
          </span>
          <Button
            type="text"
            htmlType="button"
            className={styles.pagerStep ?? ''}
            data-answer-page="next"
            aria-label="下一页"
            disabled={page >= pages - 1}
            icon={<ChevronRight size={14} />}
            onClick={() => {
              setActive((page + 1) * PAGE_SIZE);
            }}
          />
          <Button
            type="text"
            htmlType="button"
            className={styles.close ?? ''}
            data-answer-cancel
            aria-label="取消"
            icon={<X size={14} />}
            onClick={() => {
              props.onAction({ kind: 'cancel' });
            }}
          />
        </div>
      </header>
      <div className={styles.cardBody} data-answer-scroll="">
        {/* 题干与选项必须同在一条阅读流里：分成两个滚动区会在高度受限时互相覆盖。 */}
        <div className={styles.prompt} data-answer-prompt="" data-md="true" data-selectable>
          <MarkdownBody text={props.prompt} live={false} />
        </div>
        <ul className={styles.options}>
          {shown.map((choice, offset) => {
            const index = page * PAGE_SIZE + offset;
            return (
              <li key={choice.id}>
                <Button
                  type="text"
                  htmlType="button"
                  block
                  className={cx(styles.option, index === active ? styles.optionActive : undefined)}
                  data-answer-choice={choice.id}
                  data-answer-index={String(index + 1)}
                  {...(index === active ? { 'data-answer-active': 'true' } : {})}
                  aria-pressed={props.multiple === true ? selected.has(choice.id) : undefined}
                  onMouseEnter={() => {
                    setActive(index);
                  }}
                  onClick={() => {
                    pick(choice);
                  }}
                >
                  <span className={styles.badge}>{index + 1}</span>
                  <span className={styles.optionLabel}>{choice.label}</span>
                  <ArrowRight size={14} className={styles.optionGo ?? ''} />
                </Button>
              </li>
            );
          })}
          {props.multiple === true ? null : (
            <li>
              <div className={styles.other}>
                <Pencil size={14} className={styles.otherIcon ?? ''} />
                <Input.TextArea
                  variant="borderless"
                  className={styles.otherField ?? ''}
                  data-answer-text=""
                  rows={1}
                  placeholder="其他补充…"
                  value={draft}
                  onChange={(event) => {
                    setDraft(event.target.value);
                  }}
                />
              </div>
            </li>
          )}
        </ul>
      </div>
      <div className={styles.cardFoot}>
        <Button
          type="primary"
          htmlType="button"
          shape="circle"
          data-answer-submit
          aria-label="提交"
          icon={<ArrowUp size={16} />}
          onClick={submit}
        />
      </div>
    </div>
  );
}

function toggled(current: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(current);
  if (next.has(id)) {
    next.delete(id);
  } else {
    next.add(id);
  }
  return next;
}
