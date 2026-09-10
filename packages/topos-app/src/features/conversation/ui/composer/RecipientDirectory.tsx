import { Button, Input } from 'antd';
import { Folder, Settings2 } from 'lucide-react';
import { useState } from 'react';
import { canPickFolderPath, pickFolderPath } from '@/platform/desktop/pick-folder.js';
import type { ComposerRecipients } from '@/shared/lib/recipient.js';
import styles from './recipient-directory.module.css';

/** 只显示最后一段：整条绝对路径在一行里挤掉了它旁边的每一样东西，而人认的是末端那个名字。 */
function tailOf(path: string): string {
  const parts = path.split(/[\\/]/u).filter((part) => part !== '');
  return parts.at(-1) ?? path;
}

/**
 * **这一轮交给谁、在哪个目录里执行。**
 *
 * 从前这里是四样平铺的东西：`发送给 X`、`执行目录：<整条绝对路径>`、`更改目录`、
 * `配置 Agent`——全同权重、全同字号，而其中最长的那条路径把其余三样挤到换行。
 * 现在只有两件事：**交给谁**（左），**在哪儿**（右，一枚按得动的芯片）。
 *
 * 目录那一枚**优先走原生选择器**（`pick_path`，工作区那边早就在用）：让用户把绝对路径
 * 一个字符一个字符敲对，是这条路上最容易出错、也最没必要的一步。没有原生选择器时
 * （浏览器里的 `showDirectoryPicker` 拿不到绝对路径，不能当降级）退回输入框，
 * 而不是把这条路整个关掉。
 */
export function RecipientDirectory(props: {
  recipients: ComposerRecipients | undefined;
  label: string | undefined;
}) {
  const [editing, setEditing] = useState(false);
  if (props.recipients === undefined || props.label === undefined) {
    return null;
  }
  const { recipients } = props;
  if (recipients.projectLocked) {
    return (
      <div className={styles.directory}>
        <span className={styles.lead}>正在修改排队指令，执行目录保持不变。</span>
        {/*
         * 锁定态摆的仍是末端那个名字，完整路径进 `title` 与数据属性——要核对的人拿得到，
         * 而这一行本来就是"告诉你它不会变"，不是让你读一条路径。
         */}
        <span
          className={styles.chip}
          data-directory-locked={recipients.project}
          title={recipients.project || '当前工作区目录'}
        >
          <Folder size={13} aria-hidden="true" />
          {tailOf(recipients.project) || '当前工作区目录'}
        </span>
      </div>
    );
  }
  const choose = async (): Promise<void> => {
    if (!canPickFolderPath(window)) {
      setEditing(true);
      return;
    }
    const picked = await pickFolderPath(window);
    // **取消不是"选了空目录"**：那会把执行目录清掉，而用户什么都没改。
    if (picked !== undefined && picked !== '') {
      recipients.onProjectChange(picked);
      setEditing(false);
    }
  };
  return (
    <div className={styles.directory}>
      <span className={styles.lead}>发送给 {props.label}</span>
      <Button
        type="text"
        size="small"
        className={styles.chipButton ?? ''}
        aria-label={`执行目录：${recipients.project || '当前工作区目录'}`}
        title={recipients.project || '当前工作区目录'}
        onClick={() => void choose()}
      >
        <Folder size={13} aria-hidden="true" />
        {tailOf(recipients.project) || '当前工作区目录'}
      </Button>
      <Button
        type="text"
        size="small"
        className={styles.quiet ?? ''}
        icon={<Settings2 size={13} aria-hidden="true" />}
        aria-label="配置 Agent"
        onClick={recipients.onConfigure}
      />
      {editing ? (
        <Input
          aria-label="外部任务执行目录"
          value={recipients.project}
          placeholder="留空使用当前工作区目录，或输入绝对路径"
          onChange={(event) => recipients.onProjectChange(event.target.value)}
          onBlur={() => setEditing(false)}
        />
      ) : null}
    </div>
  );
}
