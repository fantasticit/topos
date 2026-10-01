import { describe, expect, it } from 'vitest';

import { modelPurposeOptionsOf } from '@/features/models/model/model-purpose-options.js';

describe('模型用途目录', () => {
  it('从未见过的插件只靠模型槽声明即可贡献用途与缺省模态', () => {
    const options = modelPurposeOptionsOf([
      {
        id: 'acme.audio',
        title: '语音合成',
        models: [
          {
            requirements: {
              anyOf: [
                {
                  purpose: 'acme.speech',
                  inputModalities: ['text'],
                  outputModalities: ['audio'],
                },
              ],
            },
          },
        ],
      },
    ]);

    expect(options).toContainEqual({
      value: 'acme.speech',
      label: '语音合成',
      inputModalities: ['text'],
      outputModalities: ['audio'],
    });
  });

  it('插件对 core 内置用途的额外模态要求不会覆盖平台缺省值', () => {
    const options = modelPurposeOptionsOf([
      {
        id: 'acme.viewer',
        title: '文档读取',
        models: [
          {
            requirements: {
              anyOf: [
                {
                  purpose: 'chat',
                  inputModalities: ['image'],
                  outputModalities: ['text'],
                },
              ],
            },
          },
        ],
      },
    ]);

    expect(options.filter((option) => option.value === 'chat')).toEqual([
      {
        value: 'chat',
        label: '对话',
        inputModalities: ['text'],
        outputModalities: ['text'],
      },
    ]);
  });
});
