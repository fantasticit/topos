import '@/app/routing/plugin-surfaces.js';
/**
 * **每一块能力在界面上都有一个中文名。**
 *
 * `capabilityBlockLabelOf` 的兜底是 `LABELS[id] ?? id`——认不出就原样显示标识。
 * 那条兜底本身是对的（一个陌生的英文词比一行被吞掉的能力强），但它同时意味着
 * **漏登记一块能力不会有任何一处报错**：宿主那边照常把它算进 `capability.list`，
 * 界面照常画出那一行，只是名字变成一串裸英文（`wiki`、`app-theme`），而
 * `rules/user-facing-copy.md` 明写不许把内部标识当名词抛给用户。
 *
 * 判据落在**结论**上而不是逐条对文案：断言"这个 id 没有落到兜底"，而不是断言它
 * 等于某个具体的词。后者会随一次正常的措辞调整误红，前者只在真的漏登记时红。
 *
 * ## 为什么这份 id 清单是抄来的，而不是从 `CAPABILITY_BLOCKS` 读的
 *
 * 那张表住在 `@topos/host`，而本包**不依赖它**（界面跑在 webview 里，宿主是另一个
 * 进程，两者只经 JSON-RPC 说话）。为了这一条把整个宿主拉进依赖表，代价远大于
 * 这里手抄十五个字符串——而手抄的那份漂移时，正是这条用例会红。
 */
import { describe, expect, it } from 'vitest';

import { capabilityBlockLabelOf } from '@/features/capabilities/model/capability-label.js';

/** 宿主 `CAPABILITY_BLOCKS` 里的 id，按那张表的声明序。 */
const CAPABILITY_IDS = [
  'work',
  'subagent',
  'external-agent',
  'team',
  'workflow',
  'memory',
  'context',
  'artifact',
  'skill',
  'app-theme',
  'image-understanding',
  'image-generation',
  'wiki',
  'mcp',
  'connectors',
  'automation',
  'desktop-pet',
  'trajectory',
];

describe('能力块在界面上的名字', () => {
  it('每一块都有名字，没有一块落到「原样显示标识」那条兜底', () => {
    const bare = CAPABILITY_IDS.filter((id) => capabilityBlockLabelOf(id) === id);

    // 防空头支票：清单塌成空表时上面那条会恒真。
    expect(CAPABILITY_IDS).toHaveLength(18);
    expect(bare).toEqual([]);
  });

  /**
   * 兜底那一条本身也要守住：将来宿主多一块而这里还没跟上时，界面要画得出那一行，
   * 而不是把它整行吞掉——后者会让用户以为这台机器上没有它。
   */
  it('认不出的标识原样显示，不吞掉那一行', () => {
    expect(capabilityBlockLabelOf('something-not-on-the-table')).toBe('something-not-on-the-table');
  });

  it('消息投递能力叫助理通道，不与 MCP 连接器混同', () => {
    expect(capabilityBlockLabelOf('connectors')).toBe('助理通道');
    expect(capabilityBlockLabelOf('connectors')).not.toBe('连接器');
  });
});
