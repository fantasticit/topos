import { Input } from 'antd';
import { AvatarField } from './AvatarField.js';
import styles from './basic-profile-fields.module.css';

/** 新建与编辑共用字段与几何约束，自动保存和输入法状态由调用者管理。 */
export function BasicProfileFields(props: {
  name: string;
  instructions: string;
  avatar: string | undefined;
  autoFocus?: boolean;
  showInstructions?: boolean;
  onName: (value: string) => void;
  onInstructions: (value: string) => void;
  onAvatar: (value: string | undefined) => void;
  onCompositionStart?: (() => void) | undefined;
  onCompositionEnd?: (() => void) | undefined;
}) {
  return (
    <div className={styles.fields} data-basic-profile-fields>
      <div className={styles.avatar}>
        <AvatarField name={props.name} value={props.avatar} onChange={props.onAvatar} />
      </div>
      <label className={styles.field}>
        名称（必填）
        <Input
          autoFocus={props.autoFocus ?? false}
          aria-label="伙伴名称"
          required
          value={props.name}
          maxLength={64}
          onChange={(event) => props.onName(event.target.value)}
        />
      </label>
      {props.showInstructions === false ? null : (
        <label className={styles.field}>
          人设与指令
          <Input.TextArea
            aria-label="人设与指令"
            value={props.instructions}
            maxLength={16384}
            autoSize={{ minRows: 4, maxRows: 12 }}
            onChange={(event) => props.onInstructions(event.target.value)}
            onCompositionStart={props.onCompositionStart}
            onCompositionEnd={props.onCompositionEnd}
          />
        </label>
      )}
    </div>
  );
}
