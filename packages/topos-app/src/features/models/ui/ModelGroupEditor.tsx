import { useEffect, useRef, useState } from 'react';
import { thinkingLabel, thinkingOptions } from '@topos/core/thinking';
import {
  ActionButton,
  Checkbox,
  EditorDialog,
  SelectField,
  Switch,
  TextField,
} from '@topos/ui/v6.js';
import type { ListedModel } from '@/platform/host/contracts/model-listings.js';
import { MAIN_MODEL_REQUIREMENTS, isListedModelCompatible } from '../model/model-compatibility.js';
import { errorMessage, type ModelGroup } from '../model/model-management.js';
import styles from './model-management.module.css';

export function ModelGroupEditor(props: {
  group: ModelGroup | null;
  inline?: boolean;
  models: readonly ListedModel[];
  onClose(): void;
  onSave(group: Record<string, unknown>): Promise<void>;
  setDirty(dirty: boolean): void;
}) {
  const [name, setName] = useState(props.group?.name ?? '');
  const [strategy, setStrategy] = useState<ModelGroup['strategy']>(
    props.group?.strategy ?? 'order',
  );
  const [reselection, setReselection] = useState<ModelGroup['reselection']>(
    props.group?.reselection ?? 'session',
  );
  const [members, setMembers] = useState<ModelGroup['members']>(props.group?.members ?? []);
  const [thinkingValue, setThinkingValue] = useState(props.group?.thinkingValue ?? '');
  const options = props.models
    .filter((model) => members.some((one) => one.profileId === model.id))
    .flatMap((model) => (model.thinking === undefined ? [] : thinkingOptions(model.thinking)));
  const thinkingChoices = [...new Map(options.map((one) => [one.value, one])).values()];
  const [error, setError] = useState('');
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const edit = (change: () => void) => {
    change();
    props.setDirty(true);
  };
  const { setDirty } = props;
  useEffect(() => () => setDirty(false), [setDirty]);
  const move = (index: number, direction: number) => {
    const next = [...members];
    const target = index + direction;
    const other = next[target];
    const current = next[index];
    if (other !== undefined && current !== undefined) {
      next[target] = current;
      next[index] = other;
      edit(() => setMembers(next));
    }
  };
  const save = async () => {
    setError('');
    try {
      await props.onSave({
        ...(props.group === null ? {} : { id: props.group.id }),
        name,
        strategy,
        reselection,
        members,
        ...(thinkingValue === '' ? {} : { thinkingValue }),
      });
      props.setDirty(false);
    } catch (cause) {
      setError(errorMessage(cause));
      throw cause;
    }
  };
  const fields = (
    <div className={styles.form}>
      {error === '' ? null : (
        <div role="alert" className={styles.error}>
          {error}
        </div>
      )}
      <TextField
        label="名称"
        value={name}
        maxLength={40}
        onChange={(event) => edit(() => setName(event.target.value))}
      />
      <SelectField
        label="选择方式"
        value={strategy}
        onChange={(event) => edit(() => setStrategy(event.target.value as ModelGroup['strategy']))}
      >
        <option value="order">按顺序选择首个可用模型</option>
        <option value="rotate">轮流选择</option>
        <option value="weighted">按权重轮流选择</option>
      </SelectField>
      <SelectField
        label="选择时机"
        value={reselection}
        onChange={(event) =>
          edit(() => setReselection(event.target.value as ModelGroup['reselection']))
        }
      >
        <option value="session">任务期间固定</option>
        <option value="input">每次新输入重新选择</option>
      </SelectField>
      <p className={styles.muted}>
        排队、重试和同一轮工具调用沿用已采用模型；连接失败时不会自动向其他来源重发。
      </p>
      <SelectField
        label="组思考参数"
        value={thinkingValue}
        onChange={(event) => edit(() => setThinkingValue(event.target.value))}
      >
        <option value="">沿用候选模型默认</option>
        {thinkingValue !== '' && !thinkingChoices.some((one) => one.value === thinkingValue) ? (
          <option value={thinkingValue}>已保存的档位（当前候选不支持）</option>
        ) : null}
        {thinkingChoices.map((one) => (
          <option key={one.value} value={one.value}>
            {thinkingLabel(one)}
          </option>
        ))}
      </SelectField>
      <p className={styles.muted}>组参数只应用于支持该档位的候选；其他候选沿用自身默认。</p>
      <fieldset>
        <legend>候选模型</legend>
        {props.models
          .filter((model) => isListedModelCompatible(model, MAIN_MODEL_REQUIREMENTS))
          .map((model) => (
            <label className={styles.row} key={model.id}>
              <span>
                {model.displayName}
                <small className={styles.muted}> · {model.channelDisplayName}</small>
              </span>
              <Checkbox
                checked={members.some((one) => one.profileId === model.id)}
                onChange={(event) =>
                  edit(() =>
                    setMembers(
                      event.target.checked
                        ? [...members, { profileId: model.id, enabled: true, weight: 1 }]
                        : members.filter((one) => one.profileId !== model.id),
                    ),
                  )
                }
              />
            </label>
          ))}
      </fieldset>
      <div aria-label="采用顺序">
        {members.map((member, index) => (
          <div key={member.profileId} className={styles.member}>
            <div>
              {props.models.find((one) => one.id === member.profileId)?.displayName ??
                '已移除的模型'}
              <div className={styles.muted}>第 {index + 1} 顺位</div>
            </div>
            <div className={styles.memberTools}>
              <Switch
                aria-label={`启用第 ${index + 1} 个成员`}
                checked={member.enabled}
                onChange={(enabled) =>
                  edit(() =>
                    setMembers(
                      members.map((one) =>
                        one.profileId === member.profileId ? { ...one, enabled } : one,
                      ),
                    ),
                  )
                }
              />
              {strategy !== 'weighted' ? null : (
                <TextField
                  label={`第 ${index + 1} 个成员权重`}
                  type="number"
                  min={1}
                  max={1000}
                  value={member.weight}
                  onChange={(event) =>
                    edit(() =>
                      setMembers(
                        members.map((one) =>
                          one.profileId === member.profileId
                            ? { ...one, weight: Number(event.target.value) }
                            : one,
                        ),
                      ),
                    )
                  }
                />
              )}
              <ActionButton disabled={index === 0} onClick={() => move(index, -1)}>
                上移
              </ActionButton>
              <ActionButton disabled={index === members.length - 1} onClick={() => move(index, 1)}>
                下移
              </ActionButton>
            </div>
          </div>
        ))}
      </div>
      {members.length === 0 ? (
        <p className={styles.muted}>空模型组可以保存；添加可用候选模型后才能用于任务。</p>
      ) : null}
    </div>
  );
  if (props.inline) {
    return (
      <div className={styles.page}>
        <h2>{props.group?.name ?? '新建模型组'}</h2>
        {fields}
        <div className={styles.toolbar}>
          <ActionButton
            emphasis="primary"
            loading={busy}
            disabled={name.trim() === ''}
            onClick={() => {
              if (saving.current) {
                return;
              }
              saving.current = true;
              setBusy(true);
              void save()
                .then(props.onClose)
                .catch(() => undefined)
                .finally(() => {
                  saving.current = false;
                  setBusy(false);
                });
            }}
          >
            保存
          </ActionButton>
          <ActionButton disabled={busy} onClick={props.onClose}>
            取消
          </ActionButton>
        </div>
      </div>
    );
  }
  return (
    <EditorDialog
      open
      title="新建模型组"
      onClose={props.onClose}
      disabled={name.trim() === ''}
      onSubmit={save}
    >
      {fields}
    </EditorDialog>
  );
}
