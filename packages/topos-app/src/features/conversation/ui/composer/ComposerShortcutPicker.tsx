import { Popover, Radio, Space } from 'antd';
import { Button } from '@topos/ui/controls.js';
import { ChevronDown as CaretDown } from '@topos/ui/icons.js';
import { useState } from 'react';

import { platformModifierLabel } from '@/features/preferences/index.js';
import type { ComposerSendShortcut } from '@/features/preferences/model/index.js';

function shortcutLabel(shortcut: ComposerSendShortcut): string {
  return shortcut === 'enter' ? 'Enter 发送' : `${platformModifierLabel()} + Enter 发送`;
}

export function ComposerShortcutPicker(props: {
  shortcut: ComposerSendShortcut;
  onChange: (shortcut: ComposerSendShortcut) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover
      trigger="click"
      placement="topRight"
      open={open}
      onOpenChange={setOpen}
      title="发送方式"
      content={
        <Radio.Group
          value={props.shortcut}
          onChange={(event) => {
            props.onChange(event.target.value as ComposerSendShortcut);
            setOpen(false);
          }}
        >
          <Space orientation="vertical" size="small">
            <Radio value="enter">Enter 发送</Radio>
            <Radio value="modifier-enter">{platformModifierLabel()} + Enter 发送</Radio>
          </Space>
        </Radio.Group>
      }
    >
      <Button
        type="text"
        htmlType="button"
        data-composer-shortcut="true"
        aria-label={`发送方式：${shortcutLabel(props.shortcut)}`}
        title={`发送方式：${shortcutLabel(props.shortcut)}`}
        icon={<CaretDown size={11} />}
      />
    </Popover>
  );
}
