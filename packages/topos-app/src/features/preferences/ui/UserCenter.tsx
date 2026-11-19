import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import { Alert } from 'antd';
import { Input } from '@topos/ui/controls.js';
import { useRef, useState } from 'react';

import styles from './preference-form.module.css';

/**
 * 设置里的**称呼**那一格。
 *
 * 引导页问过一次，但那是**唯一**一次——没有这里的话，用户填错了、改主意了、或者当初
 * 点了「跳过」，就再也没有第二个入口。而这一格与引导页写的是同一份数据
 * （`desktop/config.json` 的 `displayName` + `06-user.md` 那一节），不是另一套。
 *
 * 这一格只使用 App 通用偏好表单的排版；主题插件的样式不再进 App 构建。
 */
export function UserCenter(props: {
  displayName?: string | undefined;
  onSaveName: (displayName: string) => void | Promise<void>;
}) {
  const saved = props.displayName ?? '';
  const [draft, setDraft] = useState(saved);
  /*
   * **空串是一个合法的答案**（"不用称呼我"），所以保存钮不按"填了没有"来禁用，
   * 而按"和已存的那份一不一样"。按前者禁的话，用户想把名字删掉时会发现按钮是灰的。
   */
  const dirty = draft.trim() !== saved.trim();
  const pending = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    if (!dirty || pending.current) {
      return;
    }
    pending.current = true;
    setSaving(true);
    setError('');
    try {
      await props.onSaveName(draft);
    } catch {
      setError('未能保存称呼。您可以保留当前输入并重试。');
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };
  return (
    <div className={styles.center}>
      <section className={styles.section}>
        <h3 className={styles.heading}>称呼</h3>
        <p>
          模型将以此称呼您。该称呼仅保存在本机，并作为提示词的一部分发送给模型；留空则不使用
          称呼，模型将采用默认表述。
        </p>
        <Input
          value={draft}
          data-user-name-input=""
          placeholder="留空则不使用称呼"
          onChange={(event) => {
            setDraft(event.target.value);
          }}
          onPressEnter={() => void save()}
        />
        {error === '' ? null : <Alert type="error" showIcon title={error} />}
        <div>
          <WaitButton
            type="primary"
            disabled={!dirty}
            waiting={saving}
            data-save-user-name=""
            onClick={() => void save()}
          >
            保存
          </WaitButton>
        </div>
      </section>
    </div>
  );
}
