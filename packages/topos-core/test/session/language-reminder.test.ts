/**
 * **语言要求要在近端重申一次**（`openspec/changes/topos-thinking-language/design.md`）。
 *
 * ## 这一条守的是什么
 *
 * `prompts/90-language.md` 早就写着「思考过程同样用这门语言」，而它**只在系统提示里
 * 出现一次**——也就是整段对话的最开头。实测 907 条历史思考（用户的 `~/.topos` 日志，
 * 同一模型、同一份系统提示）：
 *
 * | 近端上下文（最近几条工具输出） | 思考用用户语言的比例 |
 * | ------------------------------ | -------------------- |
 * | 几乎没有（首轮）               | **96%**              |
 * | 中文占比 80%                   | 72%                  |
 * | 中文占比 50%                   | 66%                  |
 * | 全英文                         | **44%**              |
 *
 * 单调相关：命令、路径、代码与工具输出几乎都是英文，对话越长，近端 token 越把模型的
 * 语言选择带走。**这不是提示词没写，是它的有效期随对话长度衰减**——所以加强措辞、
 * 把那一节挪到系统提示最前都不解决问题（首轮本来就 96%）。
 *
 * 修法是在**消息流末端**每步重申一次，用既有的命名槽（同名槽只留最新一条，不堆积）。
 */
import { describe, expect, it } from 'vitest';

import {
  LANGUAGE_REMINDER_EVENT,
  LANGUAGE_REMINDER_TEXT,
  languageReminderEvent,
  projectLanguageReminder,
} from '@/session/language-reminder.js';
import { modelVisibleProjectorOf, projectionKeyOf } from '@/session/model-visible.js';

describe('语言提醒事件', () => {
  /** 投影**只搬运事件里已经记录下来的字节**：包裹文本不许在投影时拼出来（D3）。 */
  it('投影的正文逐字来自事件本身', () => {
    const event = languageReminderEvent('r1');
    const projection = projectLanguageReminder(event);

    expect(event.payload.text).toBe(LANGUAGE_REMINDER_TEXT);
    expect(projection).toEqual({
      kind: 'message',
      role: 'user',
      content: [{ kind: 'text', text: event.payload.text }],
    });
  });

  /**
   * **纯追加，不是命名槽。** 槽会先删掉上一条，而那一条此刻躺在消息流中部——那是一次
   * 货真价实的前缀改写，模型客户端的缓存守卫当场抛 `MODEL_CACHE_PREFIX_MUTATED`
   * （`fatal`，一次都不重试）。**实测过**：改成槽之后，端到端那几条整轮变 `error`。
   *
   * 这一条钉住的就是那次事故：谁把它改回 `slot`，端到端会红，而这里先红。
   */
  it('是追加一条消息，不是命名槽——槽会改写前缀，缓存守卫会把整轮打死', () => {
    expect(projectLanguageReminder(languageReminderEvent('r1')).kind).toBe('message');
  });

  /** 这种事件**已经登记过投影规则**——没有投影器的模型可见事件根本注册不进来。 */
  it('登记在模型可见注册表里', () => {
    const event = languageReminderEvent('r1');

    expect(projectionKeyOf(event)).toBe(LANGUAGE_REMINDER_EVENT);
    expect(modelVisibleProjectorOf(LANGUAGE_REMINDER_EVENT)).toBeDefined();
  });

  /**
   * **提醒里要点破稀释源**。只说"用用户的语言"的话，模型面对满屏英文工具输出时，
   * "用户的语言"本身就成了一个它要从上下文里猜的东西——而近端全是英文。
   */
  it('提醒说得出「工具输出的语言不作数」这件事', () => {
    expect(LANGUAGE_REMINDER_TEXT).toContain('工具');
    expect(LANGUAGE_REMINDER_TEXT).toContain('思考');
  });

  /**
   * **领域无关**：这是通用运行时，提醒里不许出现任何宿主业务的概念，也不许把某一门
   * 具体语言写死——写死的那一刻，英文用户就被按着用中文了。
   */
  it('不写死任何一门具体语言', () => {
    for (const word of ['中文', '英文', 'Chinese', 'English', '简体']) {
      expect(LANGUAGE_REMINDER_TEXT).not.toContain(word);
    }
  });
});
