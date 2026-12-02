/**
 * 「安装位置」节（初稿 v1 面板 A–C、E）：手填路径作兜底，留空即自动查找。
 * 保存被拒时一句「未保存：……」且不落盘；保存成功一句「已保存，无需重启应用。」。
 * 「清空」等于保存空值，恢复自动查找。
 */
import { useId, useState } from 'react';
import { Button, Input } from 'antd';
import {
  REJECTED_LINES,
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
    <div className="q4-browser-field" data-browser-path>
      <label htmlFor={inputId} className="q4-browser-label">
        浏览器路径
      </label>
      <p className="q4-browser-why">留空时自动查找常见安装位置。仅当浏览器安装在其他位置时填写。</p>
      <div className="q4-browser-control">
        <Input
          id={inputId}
          className="q4-browser-input"
          value={draft}
          placeholder="自动查找"
          maxLength={4096}
          disabled={busy}
          aria-invalid={rejected !== undefined}
          aria-describedby={rejected === undefined ? undefined : errorId}
          onChange={(event) => {
            setDraft(event.target.value);
            setState({ kind: 'idle' });
          }}
        />
        <span className="q4-browser-buttons">
          <Button
            type="primary"
            loading={busy}
            disabled={draft.trim() === saved}
            onClick={() => submit(draft.trim())}
          >
            保存
          </Button>
          <Button disabled={busy || (saved === '' && draft === '')} onClick={() => submit('')}>
            清空
          </Button>
        </span>
      </div>
      {rejected === undefined ? null : (
        <p id={errorId} className="q4-browser-error" role="alert" data-browser-rejected={rejected}>
          {REJECTED_LINES[rejected]}
        </p>
      )}
      {state.kind === 'saved' ? (
        <p className="q4-browser-why" role="status" data-browser-saved>
          已保存，无需重启应用。
        </p>
      ) : null}
    </div>
  );
}
