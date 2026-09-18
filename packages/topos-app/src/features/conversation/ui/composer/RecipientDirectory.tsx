import { Button, Input } from 'antd';
import { Folder } from '@phosphor-icons/react';
import { useState } from 'react';
import { canPickFolderPath, pickFolderPath } from '@/platform/desktop/pick-folder.js';
import { pathTail } from '@/features/conversation/model/composer/external-grant.js';
import type { ComposerRecipients } from '@/shared/lib/recipient.js';
import styles from './recipient-directory.module.css';

/**
 * **外部任务从哪个目录开始执行。**
 *
 * 只剩这一件事：它从前还兼着「发送给 X」那句话与一枚没有标签的齿轮，而那两样现在
 * 归 `ExternalGrantRow`——一格只答一个问题，是那次重做的整条理由（同一个目录此前在
 * 一坞里出现两次，正是"这一格顺手也说说别的"攒出来的）。
 *
 * 目录那一枚**优先走原生选择器**（`pick_path`，工作区那边早就在用）：让用户把绝对路径
 * 一个字符一个字符敲对，是这条路上最容易出错、也最没必要的一步。没有原生选择器时
 * （浏览器里的 `showDirectoryPicker` 拿不到绝对路径，不能当降级）退回输入框，
 * 而不是把这条路整个关掉。
 *
 * 屏幕上摆的是**末端那个名字**，完整路径进 `title` 与 `aria-label`——要核对的人拿得到，
 * 不要核对的人不被一条绝对路径挤到换行。
 */
export function RecipientDirectory(props: { recipients: ComposerRecipients }) {
  const [editing, setEditing] = useState(false);
  const { recipients } = props;
  const shown = pathTail(recipients.project) || '当前工作区目录';
  if (recipients.projectLocked) {
    /*
     * 锁定态摆的仍是末端那个名字，完整路径进 `title` 与数据属性——要核对的人拿得到，
     * 而这一格本来就是"告诉您它不会变"，不是让您读一条路径。
     */
    return (
      <span
        className={styles.chip}
        data-directory-locked={recipients.project}
        title={recipients.project || '当前工作区目录'}
      >
        <Folder size={13} aria-hidden="true" />
        {shown}
      </span>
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
    <>
      <Button
        type="text"
        size="small"
        className={styles.chipButton ?? ''}
        aria-label={`执行目录：${recipients.project || '当前工作区目录'}`}
        title={recipients.project || '当前工作区目录'}
        onClick={() => void choose()}
      >
        <Folder size={13} aria-hidden="true" />
        {shown}
      </Button>
      {editing ? (
        <Input
          aria-label="外部任务执行目录"
          value={recipients.project}
          placeholder="留空使用当前工作区目录，或输入绝对路径"
          onChange={(event) => recipients.onProjectChange(event.target.value)}
          onBlur={() => setEditing(false)}
        />
      ) : null}
    </>
  );
}
