import { describe, expect, it } from 'vitest';

import { kindFromName, kindOfRawModel } from '@/classify.js';

describe('kindFromName', () => {
  it.each([
    ['tts-1-hd-1106', 'speech'],
    ['gpt-audio-1.5', 'speech'],
    ['whisper-1', 'transcription'],
    ['bge-m3', 'embedding'],
    ['text-embedding-3-small', 'embedding'],
    ['bge-reranker-v2-m3', 'rerank'],
    ['qwen-image', 'image'],
    ['qwen_image_edit', 'image'],
    ['Wan2.2-T2V-A14B', 'video'],
    ['vidu/viduq3-pro_text2video', 'video'],
    ['gpt-realtime-mini', 'realtime'],
  ])('%s → %s', (id, kind) => {
    expect(kindFromName(id)).toBe(kind);
  });

  it.each(['openpangu-2.0-pro', 'qwen3-32b', 'glm-5.2', 'qwen2.5-vl-72b', 'swan-large'])(
    '%s 判断不了',
    (id) => {
      expect(kindFromName(id)).toBe('unknown');
    },
  );
});

describe('kindOfRawModel', () => {
  it('显式类型优先于输出模态', () => {
    expect(kindOfRawModel('image', ['text', 'image'])).toBe('image');
    expect(kindOfRawModel('reranking', ['text'])).toBe('rerank');
  });

  it('没有类型时看输出模态', () => {
    expect(kindOfRawModel(undefined, ['image'])).toBe('image');
    expect(kindOfRawModel(undefined, ['audio'])).toBe('speech');
    expect(kindOfRawModel(undefined, ['video'])).toBe('video');
    expect(kindOfRawModel(undefined, ['text'])).toBe('chat');
  });
});
