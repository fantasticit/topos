import { ModelError, type ModelStreamChunk } from '../types.js';
import { createRepetitionGuard } from '../degenerate.js';

const OPEN = '<mm:think>';
const CLOSE = '</mm:think>';
type TextKind = 'text_delta' | 'reasoning_delta';
const emit = (type: TextKind, text: string): ModelStreamChunk[] =>
  text === '' ? [] : [{ type, text }];

/** 主通道实时交付，兼容副本在收尾时去重；不同片段不丢弃。 */
export class ReasoningChannels {
  private primary: 'native' | 'inline' | undefined;
  private native = '';
  private inline = '';
  private guards = { native: createRepetitionGuard(), inline: createRepetitionGuard() };

  preferNative(available: boolean): void {
    if (available && this.primary === undefined) {
      this.primary = 'native';
    }
  }

  push(source: 'native' | 'inline', text: string): ModelStreamChunk[] {
    if (text === '') {
      return [];
    }
    this.primary ??= source;
    this[source] += text;
    if (this.guards[source].check('reasoning', this[source]) !== undefined) {
      throw new ModelError(
        'MODEL_DEGENERATE_OUTPUT',
        '模型思考陷入重复，本次生成已中止。请重新发送；若反复出现，请更换模型。',
        { category: 'degenerate-output', retryable: true },
      );
    }
    return this.primary === source ? emit('reasoning_delta', text) : [];
  }

  tail(): ModelStreamChunk[] {
    const main = this.primary === 'native' ? this.native : this.inline;
    const extra = this.primary === 'native' ? this.inline : this.native;
    return extra === '' || extra === main
      ? []
      : emit('reasoning_delta', `${main === '' ? '' : '\n'}${extra}`);
  }
}

/** 仅识别响应开头的兼容端点思考包装，正文及代码里的同名标签保持原样。 */
export class InlineReasoningSplitter {
  private phase: 'prefix' | 'reasoning' | 'answer' = 'prefix';
  private buffer = '';

  push(text: string): ModelStreamChunk[] {
    if (this.phase === 'answer') {
      return emit('text_delta', text);
    }
    if (this.phase === 'reasoning') {
      return this.reasoning(text);
    }
    this.buffer += text;
    const candidate = this.buffer.trimStart();
    const withinPrefix = this.buffer.length - candidate.length <= 64;
    const incomplete = [OPEN, CLOSE].some(
      (tag) => tag.startsWith(candidate) && candidate.length < tag.length,
    );
    if (withinPrefix && incomplete) {
      return [];
    }
    const buffered = this.buffer;
    this.buffer = '';
    if (withinPrefix && candidate.startsWith(OPEN)) {
      this.phase = 'reasoning';
      const whitespace = buffered.slice(0, buffered.length - candidate.length);
      return this.reasoning(whitespace + candidate.slice(OPEN.length));
    }
    this.phase = 'answer';
    if (withinPrefix && candidate.startsWith(CLOSE)) {
      return emit('text_delta', candidate.slice(CLOSE.length));
    }
    return emit('text_delta', buffered);
  }

  finish(): ModelStreamChunk[] {
    const remaining = this.buffer;
    this.buffer = '';
    return emit(this.phase === 'reasoning' ? 'reasoning_delta' : 'text_delta', remaining);
  }

  private reasoning(text: string): ModelStreamChunk[] {
    this.buffer += text;
    const close = this.buffer.indexOf(CLOSE);
    if (close !== -1) {
      const thought = this.buffer.slice(0, close);
      const answer = this.buffer.slice(close + CLOSE.length);
      this.buffer = '';
      this.phase = 'answer';
      return [...emit('reasoning_delta', thought), ...emit('text_delta', answer)];
    }
    let held = 0;
    for (let length = 1; length < CLOSE.length && length <= this.buffer.length; length += 1) {
      if (CLOSE.startsWith(this.buffer.slice(-length))) {
        held = length;
      }
    }
    const ready = this.buffer.slice(0, this.buffer.length - held);
    this.buffer = held === 0 ? '' : this.buffer.slice(-held);
    return emit('reasoning_delta', ready);
  }
}

export function isMiniMaxModel(model: string): boolean {
  return model.split('/').some((part) => /^minimax(?:[-_:]|$)/i.test(part));
}

export function splitInlineReasoning(text: string, model: string) {
  if (!isMiniMaxModel(model)) {
    return { text, reasoning: '' };
  }
  const splitter = new InlineReasoningSplitter();
  const chunks = [...splitter.push(text), ...splitter.finish()];
  return {
    text: chunks
      .filter((chunk) => chunk.type === 'text_delta')
      .map((chunk) => chunk.text)
      .join(''),
    reasoning: chunks
      .filter((chunk) => chunk.type === 'reasoning_delta')
      .map((chunk) => chunk.text)
      .join(''),
  };
}
