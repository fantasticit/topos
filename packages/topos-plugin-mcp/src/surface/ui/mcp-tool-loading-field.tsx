import { Select } from 'antd';

import { toolLoadingOf, type McpToolLoadingValue } from '../model/mcp-view-helpers.js';
import styles from './mcp-center.module.css';

const HELP: Readonly<Record<McpToolLoadingValue, string>> = {
  deferred:
    '模型先只看到工具名称，用到某个工具时再读取它的说明与参数。工具较多的服务建议保留此项，可减少每轮对话占用的上下文窗口。',
  eager:
    '每轮对话都向模型提供全部工具的说明与参数。适合工具较少的服务；工具较多时会占用大量上下文窗口。',
};

/**
 * 编辑器「高级选项」里的「工具加载」一格。`value` 是服务写过的值或本次编辑选过的值，
 * 缺席表示从未写过——呈现按有效值（按需加载），但调用方保存时不带这一格。
 */
export function McpToolLoadingField(props: {
  readonly value: McpToolLoadingValue | undefined;
  readonly onChange: (value: McpToolLoadingValue) => void;
}) {
  const effective = toolLoadingOf({ toolLoading: props.value });
  return (
    <label className={styles.advancedWide}>
      <span>工具加载</span>
      <Select
        data-mcp-field="tool-loading"
        value={effective}
        options={[
          {
            value: 'deferred',
            label: <span data-mcp-tool-loading-option="deferred">按需加载</span>,
          },
          { value: 'eager', label: <span data-mcp-tool-loading-option="eager">全部加载</span> },
        ]}
        onChange={(value: McpToolLoadingValue) => props.onChange(value)}
      />
      <small data-mcp-tool-loading-help={effective}>{HELP[effective]}</small>
    </label>
  );
}
