import { Button, Input } from 'antd';
import { useState } from 'react';

import styles from './theme-center.module.css';

/**
 * 设置里的**称呼**那一格。
 *
 * 引导页问过一次，但那是**唯一**一次——没有这里的话，用户填错了、改主意了、或者当初
 * 点了「跳过」，就再也没有第二个入口。而这一格与引导页写的是同一份数据
 * （`desktop/config.json` 的 `displayName` + `06-user.md` 那一节），不是另一套。
 *
 * 复用 `theme-center.module.css` 的排版类：这一格与外观那几段长得一样（一行小标题、
 * 一段说明、一行控件），另起一份 CSS 只会让两处慢慢漂开。
 */
export function UserCenter(props: {
  displayName?: string | undefined;
  onSaveName: (displayName: string) => void;
}) {
  const saved = props.displayName ?? '';
  const [draft, setDraft] = useState(saved);
  /*
   * **空串是一个合法的答案**（"不用称呼我"），所以保存钮不按"填了没有"来禁用，
   * 而按"和已存的那份一不一样"。按前者禁的话，用户想把名字删掉时会发现按钮是灰的。
   */
  const dirty = draft.trim() !== saved.trim();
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
          onPressEnter={() => {
            if (dirty) {
              props.onSaveName(draft);
            }
          }}
        />
        <div>
          <Button
            type="primary"
            disabled={!dirty}
            data-save-user-name=""
            onClick={() => {
              props.onSaveName(draft);
            }}
          >
            保存
          </Button>
        </div>
      </section>
    </div>
  );
}
