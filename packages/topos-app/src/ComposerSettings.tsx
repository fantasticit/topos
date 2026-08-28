import { Flex, Form, Radio } from 'antd';

import type { ComposerSendShortcut } from './composer-shortcut.js';
import { platformModifierLabel } from './app-shortcuts.js';

export function ComposerSettings(props: {
  shortcut: ComposerSendShortcut;
  onChange: (shortcut: ComposerSendShortcut) => void;
}) {
  return (
    <Form layout="vertical" data-composer-settings="true">
      <Form.Item
        label="对话发送"
        extra="选择一种发送方式后，另一种按键方式将用于换行。Shift + Enter 始终用于换行。"
      >
        <Radio.Group
          value={props.shortcut}
          onChange={(event) => {
            props.onChange(event.target.value as ComposerSendShortcut);
          }}
        >
          <Flex vertical gap="small">
            <Radio value="enter">Enter 发送</Radio>
            <Radio value="modifier-enter">{platformModifierLabel()} + Enter 发送</Radio>
          </Flex>
        </Radio.Group>
      </Form.Item>
    </Form>
  );
}
