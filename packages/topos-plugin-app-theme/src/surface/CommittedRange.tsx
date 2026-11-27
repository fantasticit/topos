import { useEffect, useRef, useState } from 'react';
import { RangeField } from '@topos/ui/v6.js';

/** 保持 基础界面 滑杆，只在本次键盘或指针调整结束时提交一次。 */
export function CommittedRange(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  disabled?: boolean;
  onCommit: (value: number) => Promise<void>;
}) {
  const [draft, setDraft] = useState(props.value);
  const [busy, setBusy] = useState(false);
  const current = useRef({ props, draft, pending: false });
  current.current.props = props;
  current.current.draft = draft;
  useEffect(() => {
    setDraft(props.value);
  }, [props.value]);
  useEffect(() => {
    const commit = () => {
      const state = current.current;
      if (state.pending || state.draft === state.props.value) {
        return;
      }
      state.pending = true;
      setBusy(true);
      void state.props
        .onCommit(state.draft)
        .catch(() => undefined)
        .finally(() => {
          state.pending = false;
          setBusy(false);
        });
    };
    for (const type of ['pointerup', 'mouseup', 'keyup', 'focusout']) {
      document.addEventListener(type, commit);
    }
    return () => {
      for (const type of ['pointerup', 'mouseup', 'keyup', 'focusout']) {
        document.removeEventListener(type, commit);
      }
    };
  }, []);
  return (
    <div className="committed-range">
      <RangeField
        label={props.label}
        min={props.min}
        max={props.max}
        value={draft}
        disabled={props.disabled === true || busy}
        onChange={setDraft}
      />
    </div>
  );
}
