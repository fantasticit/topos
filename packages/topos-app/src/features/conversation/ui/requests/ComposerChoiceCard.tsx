import { Radio } from 'antd';
import { Button, Checkbox, Input } from '@topos/ui/controls.js';
import { ChevronLeft as CaretLeft, ChevronRight as CaretRight } from '@topos/ui/icons.js';
import { useEffect, useRef, useState } from 'react';
import { answerEnterIntent } from '@/features/conversation/model/requests/composer-answer-key.js';
import type { AnswerAction } from '@/features/conversation/model/requests/pending-request.js';
import { insertAnswerLineBreak } from '@/features/conversation/ui/requests/answer-line-break.js';
import { RequestPrompt } from '@/features/conversation/ui/requests/RequestPrompt.js';
import styles from '@/features/conversation/ui/requests/composer-answer.module.css';
import {
  DEFAULT_COMPOSER_SEND_SHORTCUT,
  type ComposerSendShortcut,
} from '@/features/preferences/model/index.js';

const PAGE_SIZE = 5;
interface Choice {
  readonly id: string;
  readonly label: string;
}

/** 选择与提交分离；翻页只改变浏览位置，不隐式选择答案。 */
export function ComposerChoiceCard(props: {
  pendingId: string;
  prompt: string;
  choices: readonly Choice[];
  multiple?: boolean;
  allowCustom?: boolean;
  sendShortcut?: ComposerSendShortcut;
  onAction: (action: AnswerAction) => void;
}) {
  const [page, setPage] = useState(0);
  const [draft, setDraft] = useState('');
  const [custom, setCustom] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setPage(0);
    setDraft('');
    setCustom(false);
    setSelected([]);
    root.current?.focus({ preventScroll: true });
  }, [props.pendingId]);
  const pages = Math.max(1, Math.ceil(props.choices.length / PAGE_SIZE));
  const shown = props.choices.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const valid = custom ? draft.trim() !== '' : selected.length > 0;
  const choose = (ids: string[]) => {
    setSelected(ids);
    setCustom(false);
  };
  const submit = () => {
    if (!valid) {
      return;
    }
    if (custom) {
      props.onAction({ kind: 'text', value: draft.trim() });
      return;
    }
    const choices = props.choices.filter((choice) => selected.includes(choice.id));
    if (props.multiple === true) {
      props.onAction({
        kind: 'choices',
        choiceIds: choices.map((c) => c.id),
        value: choices.map((c) => c.label).join('、'),
      });
    } else if (choices[0] !== undefined) {
      props.onAction({ kind: 'choice', choiceId: choices[0].id, value: choices[0].label });
    }
  };
  return (
    <div
      ref={root}
      tabIndex={-1}
      className={styles.card}
      data-answer-card={props.pendingId}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) {
          return;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          props.onAction({ kind: 'cancel' });
          return;
        }
        const field = event.target instanceof HTMLTextAreaElement ? event.target : undefined;
        if (field !== undefined) {
          const intent = answerEnterIntent(
            props.sendShortcut ?? DEFAULT_COMPOSER_SEND_SHORTCUT,
            event.nativeEvent,
          );
          if (intent === 'native') {
            return;
          }
          event.preventDefault();
          if (intent === 'line-break') {
            setDraft(insertAnswerLineBreak(field));
          } else {
            submit();
          }
          return;
        }
        if (
          answerEnterIntent(
            props.sendShortcut ?? DEFAULT_COMPOSER_SEND_SHORTCUT,
            event.nativeEvent,
          ) === 'submit' &&
          !(event.target as HTMLElement).closest('button')
        ) {
          event.preventDefault();
          submit();
        }
      }}
    >
      <div className={styles.cardHead} hidden={pages === 1}>
        <div
          className={styles.pager}
          data-answer-pager
          data-answer-page-index={String(page + 1)}
          data-answer-page-count={String(pages)}
        >
          {/*
           * 这三格的样式此前一格都没接上（`composer-answer.module.css` 里那段注释
           * 记着为什么）：两枚键渲染成 antd 缺省的 32px 方框，计数那一格不是等宽数字，
           * 翻到两位数时左右会抖。
           */}
          <Button
            className={styles.pagerStep ?? ''}
            type="text"
            data-answer-page="prev"
            aria-label="上一页"
            disabled={page === 0}
            icon={<CaretLeft size={14} />}
            onClick={() => setPage(page - 1)}
          />
          <span className={styles.pagerAt}>
            {page + 1}/{pages}
          </span>
          <Button
            className={styles.pagerStep ?? ''}
            type="text"
            data-answer-page="next"
            aria-label="下一页"
            disabled={page >= pages - 1}
            icon={<CaretRight size={14} />}
            onClick={() => setPage(page + 1)}
          />
        </div>
      </div>
      <div className={styles.cardBody} data-answer-scroll>
        <RequestPrompt text={props.prompt} />
        {props.multiple === true ? (
          <Checkbox.Group
            className={styles.options ?? ''}
            value={custom ? [] : selected}
            onChange={(ids) =>
              choose([
                ...(custom
                  ? []
                  : selected.filter((id) => !shown.some((choice) => choice.id === id))),
                ...ids.map(String),
              ])
            }
            aria-label="选择回答（可多选）"
          >
            {shown.map((choice, index) => (
              <Checkbox
                key={choice.id}
                value={choice.id}
                className={styles.option ?? ''}
                data-answer-choice={choice.id}
                data-answer-index={String(page * PAGE_SIZE + index + 1)}
              >
                {choice.label}
              </Checkbox>
            ))}
          </Checkbox.Group>
        ) : (
          <Radio.Group
            className={styles.options ?? ''}
            value={custom ? undefined : selected[0]}
            onChange={(event) => choose([String(event.target.value)])}
            aria-label="选择回答"
          >
            {shown.map((choice, index) => (
              <Radio
                key={choice.id}
                value={choice.id}
                className={styles.option ?? ''}
                data-answer-choice={choice.id}
                data-answer-index={String(page * PAGE_SIZE + index + 1)}
              >
                {choice.label}
              </Radio>
            ))}
          </Radio.Group>
        )}
        {props.allowCustom === false ? null : (
          <Button
            type="text"
            className={styles.customToggle ?? ''}
            data-answer-custom
            aria-expanded={custom}
            onClick={() => setCustom(!custom)}
          >
            其他回答
          </Button>
        )}
        {custom ? (
          <Input.TextArea
            autoFocus
            data-answer-text
            aria-label="其他回答"
            placeholder="输入你的答复或补充要求"
            value={draft}
            rows={3}
            onChange={(event) => setDraft(event.target.value)}
          />
        ) : null}
      </div>
      <div className={styles.cardFoot}>
        <Button
          type="primary"
          htmlType="button"
          data-answer-submit
          disabled={!valid}
          onClick={submit}
        >
          提交回答
        </Button>
        <Button
          type="text"
          htmlType="button"
          data-answer-cancel
          onClick={() => props.onAction({ kind: 'cancel' })}
        >
          取消
        </Button>
      </div>
    </div>
  );
}
