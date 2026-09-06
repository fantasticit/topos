/**
 * **配置文件名只有一处定义。**
 *
 * 界面要拿它告诉用户"你的配置在哪"，运行时要拿它读写文件。各写一份字面量的下场
 * 很轻但很讨厌：改了键名，运行时读新的、界面显示旧的，用户照着界面去找会扑空，
 * 而没有任何地方会报错。
 *
 * 界面只引得到 `@topos/core/protocol`（`@topos/core` 那一侧带着 `node:fs`，
 * 进不了浏览器），所以定义住在协议层。
 */
import { SYSTEM_CONFIG_KEY } from '@topos/core/protocol';
import { describe, expect, it } from 'vitest';

import { MODEL_CONFIG_KEY } from '@/features/models/model/model-providers.js';

describe('配置文件名', () => {
  it('界面用的就是协议层那一个，不是另抄的字面量', () => {
    expect(MODEL_CONFIG_KEY).toBe(SYSTEM_CONFIG_KEY);
  });
});
