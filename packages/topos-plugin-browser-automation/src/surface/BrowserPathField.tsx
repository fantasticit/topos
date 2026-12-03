/**
 * 「浏览器路径」行（初稿 S1、S2）：手填路径作兜底，留空即自动查找。交互沿用旧设置页：
 * 保存被拒时给一句原因且不落盘；保存成功给一句确认；「清空」等于保存空值，恢复自动查找。
 * 保存在途时输入框与两个按钮都不再接受操作。
 */
import { useId, useState } from 'react';
import { Button, Input } from 'antd';
import { SettingsRow } from '@topos/ui/v6.js';
import {
  CLEAR,
  PATH_HINT,
  PATH_LABEL,
  PATH_PLACEHOLDER,
  REJECTED_LINES,
  SAVE,
  SAVED,
  type BrowserSettingsView,
  type ExecutableProblem,
} from './browser-status.js';

type SaveState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'saving' }
  | { readonly kind: 'saved' }
  | { readonly kind: 'rejected'; readonly problem: ExecutableProblem };

export function BrowserPathField(props: {
  readonly view: BrowserSettingsView;
  /** 失败（非校验拒绝）时抛出，由页面统一给出错误与重新读取。 */
  readonly onSave: (executable: string) => Promise<BrowserSettingsView>;
}) {
  const inputId = useId();
  const errorId = useId();
  const [draft, setDraft] = useState(props.view.executable);
  const [state, setState] = useState<SaveState>({ kind: 'idle' });
  const saved = props.view.executable;
  const busy = state.kind === 'saving';
  const submit = (value: string) => {
    setState({ kind: 'saving' });
    props.onSave(value).then(
      (result) => {
        if (result.rejected === undefined) {
          setDraft(result.executable);
          setState({ kind: 'saved' });
        } else {
          setState({ kind: 'rejected', problem: result.rejected });
        }
      },
      () => setState({ kind: 'idle' }),
    );
  };
  const rejected = state.kind === 'rejected' ? state.problem : undefined;
  return (
    <SettingsRow title={PATH_LABEL} description={PATH_HINT} htmlFor={inputId}>
      <div className="ba-path ba-below" data-browser-path>
        <Input
          id={inputId}
          className="ba-path-input"
          value={draft}
          placeholder={PATH_PLACEHOLDER}
          maxLength={4096}
          disabled={busy}
          aria-invalid={rejected !== undefined}
          aria-describedby={rejected === undefined ? undefined : errorId}
          onChange={(event) => {
            setDraft(event.target.value);
            setState({ kind: 'idle' });
          }}
        />
        <span className="ba-path-buttons">
          <Button
            data-browser-save
            type="primary"
            loading={busy}
            disabled={draft.trim() === saved}
            onClick={() => submit(draft.trim())}
          >
            {SAVE}
          </Button>
          <Button
            data-browser-clear
            disabled={busy || (saved === '' && draft === '')}
            onClick={() => submit('')}
          >
            {CLEAR}
          </Button>
        </span>
        {rejected === undefined ? null : (
          <p id={errorId} className="ba-path-error" role="alert" data-browser-rejected={rejected}>
            {REJECTED_LINES[rejected]}
          </p>
        )}
        {state.kind === 'saved' ? (
          <p className="ba-path-note" role="status" data-browser-saved>
            {SAVED}
          </p>
        ) : null}
      </div>
    </SettingsRow>
  );
}
