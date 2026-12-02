import { Form, Select } from 'antd';
import { Button, Checkbox, Input } from '@topos/ui/controls.js';
import { ChevronRight as CaretRight, Pencil, Plus, X } from '@topos/ui/icons.js';
import { useId, useState } from 'react';
import { thinkingLabel, thinkingOptions, type ThinkingConfig } from '@topos/core/thinking';

import {
  newThinkingConfig,
  saveCustomThinking,
  setThinkingOption,
  THINKING_PRESETS,
  type LevelThinking,
} from '../model/thinking-draft.js';
import styles from './model-profile-form.module.css';
import thinkingStyles from './model-thinking.module.css';

type Props = { value: ThinkingConfig | undefined; onChange: (value: ThinkingConfig) => void };

export function ModelThinkingFields({ value, onChange }: Props) {
  const id = useId();
  const options = thinkingOptions(value);
  const defaultValue =
    value?.kind === 'toggle' || value?.kind === 'levels' ? value.defaultValue : '';
  const invalidDefault =
    defaultValue !== '' && !options.some((item) => item.value === defaultValue);
  return (
    <>
      <Form.Item label="配置方式" htmlFor={`${id}-kind`}>
        <Select
          id={`${id}-kind`}
          data-thinking-kind
          value={value?.kind ?? null}
          placeholder="请选择"
          options={[
            { value: 'toggle', label: '仅开关' },
            { value: 'levels', label: '多档位' },
            { value: 'fixed', label: '不支持调整' },
          ]}
          onChange={(kind: ThinkingConfig['kind']) => onChange(newThinkingConfig(kind))}
        />
      </Form.Item>
      {value?.kind === 'levels' && <ThinkingLevels value={value} onChange={onChange} />}
      {value !== undefined && value.kind !== 'fixed' && (
        <>
          <Form.Item
            label="默认选项"
            required
            htmlFor={`${id}-default`}
            validateStatus={invalidDefault ? 'error' : ''}
            help={invalidDefault ? '默认选项已取消，请重新选择' : undefined}
          >
            <Select
              id={`${id}-default`}
              data-thinking-default
              value={invalidDefault || defaultValue === '' ? null : defaultValue}
              placeholder="请选择默认选项"
              status={invalidDefault ? 'error' : ''}
              options={options.map((item) => ({ value: item.value, label: thinkingLabel(item) }))}
              onChange={(next: string) => onChange({ ...value, defaultValue: next })}
            />
          </Form.Item>
          <ThinkingMapping value={value} onChange={onChange} />
        </>
      )}
    </>
  );
}

function ThinkingLevels({
  value,
  onChange,
}: {
  value: LevelThinking;
  onChange: (next: LevelThinking) => void;
}) {
  const [editor, setEditor] = useState<{ value: string; label: string; editing?: string }>();
  const [error, setError] = useState('');
  const id = useId();
  const custom = value.options.filter(
    (item) => !THINKING_PRESETS.some((preset) => preset.value === item.value),
  );
  const save = () => {
    if (editor === undefined) {
      return;
    }
    try {
      onChange(saveCustomThinking(value, editor.value, editor.label, editor.editing));
      setEditor(undefined);
      setError('');
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  return (
    <>
      <Form.Item label={<span id={`${id}-options`}>可选档位</span>}>
        <div className={thinkingStyles.choices} role="group" aria-labelledby={`${id}-options`}>
          {THINKING_PRESETS.map((preset) => {
            const item = value.options.find((option) => option.value === preset.value) ?? preset;
            return (
              <Checkbox
                key={item.value}
                checked={item.enabled}
                data-thinking-option={item.value}
                onChange={(event) =>
                  onChange(setThinkingOption(value, { ...item, enabled: event.target.checked }))
                }
              >
                {thinkingLabel(item)}
              </Checkbox>
            );
          })}
          {custom.map((item) => (
            <div key={item.value} className={thinkingStyles.customOption}>
              <Checkbox
                checked={item.enabled}
                data-thinking-option={item.value}
                onChange={(event) =>
                  onChange(setThinkingOption(value, { ...item, enabled: event.target.checked }))
                }
              >
                {thinkingLabel(item)}
              </Checkbox>
              <Button
                type="text"
                size="small"
                aria-label={`编辑 ${thinkingLabel(item)}`}
                icon={<Pencil size={12} />}
                onClick={() => {
                  setEditor({ value: item.value, label: item.label ?? '', editing: item.value });
                  setError('');
                }}
              />
              <Button
                type="text"
                size="small"
                aria-label={`移除 ${thinkingLabel(item)}`}
                icon={<X size={12} />}
                onClick={() =>
                  onChange({
                    ...value,
                    options: value.options.filter((option) => option.value !== item.value),
                  })
                }
              />
            </div>
          ))}
          <Button
            type="dashed"
            icon={<Plus size={14} />}
            onClick={() => {
              setEditor({ value: '', label: '' });
              setError('');
            }}
          >
            自定义
          </Button>
        </div>
      </Form.Item>
      {editor !== undefined && (
        <div className={thinkingStyles.editor}>
          <Form.Item label="显示名称" htmlFor={`${id}-label`}>
            <Input
              id={`${id}-label`}
              value={editor.label}
              placeholder="可选"
              onChange={(event) => setEditor({ ...editor, label: event.target.value })}
            />
          </Form.Item>
          <Form.Item
            label="参数值"
            htmlFor={`${id}-value`}
            validateStatus={error === '' ? '' : 'error'}
            help={error || undefined}
          >
            <Input
              id={`${id}-value`}
              value={editor.value}
              onPressEnter={save}
              onChange={(event) => {
                setEditor({ ...editor, value: event.target.value });
                setError('');
              }}
            />
          </Form.Item>
          <div className={thinkingStyles.editorActions}>
            <Button onClick={save}>{editor.editing === undefined ? '添加' : '保存'}</Button>
            <Button
              type="text"
              aria-label="取消编辑"
              icon={<X size={14} />}
              onClick={() => setEditor(undefined)}
            />
          </div>
        </div>
      )}
    </>
  );
}

function ThinkingMapping({
  value,
  onChange,
}: {
  value: Exclude<ThinkingConfig, { kind: 'fixed' }>;
  onChange: Props['onChange'];
}) {
  const id = useId();
  /* 缺省收起：多数用户不需要改映射，摊开只会把这一段的重心从「默认选项」挪走。 */
  const [open, setOpen] = useState(false);
  const options =
    value.kind === 'toggle'
      ? [
          { value: 'thinking.type', label: 'thinking.type（enabled / disabled）' },
          { value: 'enable_thinking', label: 'enable_thinking（true / false）' },
        ]
      : [
          { value: 'reasoning_effort', label: 'reasoning_effort' },
          { value: 'thinking.type+reasoning_effort', label: 'thinking.type + reasoning_effort' },
          {
            value: 'enable_thinking+reasoning_effort',
            label: 'enable_thinking + reasoning_effort',
          },
        ];
  return (
    /*
     * 原生 `<details>` 换成受控结构，理由与「高级设置」那一处逐字相同：原生 details
     * 的高度没法只靠 CSS 过渡（`::details-content` 太新，WKWebView 上不能依赖），
     * 于是箭头在转、正文在跳。换掉之后 summary 白送的那几样逐条补回来——真 `<button>`
     * 天生响应回车与空格，`aria-controls` 指向正文容器，收起时正文挂 `inert`
     * （`hidden` 会把高度直接抹掉，过渡当场作废；`inert` 只摘读屏与 Tab，盒子还在）。
     */
    <section className={thinkingStyles.mapping} data-thinking-mapping={String(open)}>
      {/* 用 antd `Button` 而不是手写原生按钮——理由与全仓那条规矩见 `chrome-button` 用例。 */}
      <Button
        type="text"
        className={thinkingStyles.mappingSummary ?? ''}
        data-thinking-mapping-toggle="true"
        aria-expanded={open}
        aria-controls={`${id}-mapping`}
        icon={<CaretRight size={14} className={styles.advancedCaret ?? ''} aria-hidden="true" />}
        onClick={() => {
          setOpen(!open);
        }}
      >
        参数映射
      </Button>
      <div
        id={`${id}-mapping`}
        className={thinkingStyles.mappingBody}
        data-thinking-mapping-body="true"
        {...(open ? {} : { inert: true })}
      >
        <div className={thinkingStyles.mappingInner}>
          <Form.Item label="请求参数" htmlFor={id} extra="请按当前模型端点的接口定义选择。">
            <Select
              id={id}
              value={value.mapping}
              options={options}
              onChange={(mapping: typeof value.mapping) =>
                onChange({ ...value, mapping } as ThinkingConfig)
              }
            />
          </Form.Item>
        </div>
      </div>
    </section>
  );
}
