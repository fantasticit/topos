import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ModelTransport, ModelStreamChunk, TransportRequest } from '@topos/core';

export async function externalWireFixture(home: string) {
  const project = path.join(home, 'external-project');
  await mkdir(project);
  await writeFile(
    path.join(project, 'app-server'),
    `
const fs = require('node:fs');
const readline = require('node:readline');
const emit = value => process.stdout.write(JSON.stringify(value) + '\\n');
if (process.env.TOPOS_API_KEY) throw new Error('凭证泄漏');
readline.createInterface({input:process.stdin}).on('line', line => {
  const r=JSON.parse(line);
  if(r.method==='initialize') emit({id:r.id,result:{}});
  if(r.method==='thread/start') emit({id:r.id,result:{thread:{id:'external-'+process.pid}}});
  if(r.method==='thread/resume') emit({id:r.id,result:{thread:{id:r.params.threadId}}});
  if(r.method==='turn/start') {
    emit({id:r.id,result:{turn:{id:'external-turn'}}});
    let done=false;
    const finish=()=>{ if(done || !fs.existsSync('release')) return; done=true; watcher.close();
      emit({method:'item/agentMessage/delta',params:{itemId:'answer',delta:'EXTERNAL_RESULT_PROOF'}});
      emit({method:'turn/completed',params:{turn:{id:'external-turn',status:'completed'}}});
    };
    const watcher=fs.watch('.',finish); fs.writeFileSync('started','started'); finish();
  }
});
`,
  );
  const requests: TransportRequest[] = [];
  let count = 0;
  const transport: ModelTransport = {
    id: 'external-wire',
    async *stream(request): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: String(count) };
      if (count++ === 0) {
        yield {
          type: 'tool_call_start',
          callId: 'dispatch-external',
          name: 'external_agent_dispatch',
        };
        yield {
          type: 'tool_call_input_delta',
          callId: 'dispatch-external',
          partialJson: JSON.stringify({ agent: 'codex', task: '执行任务', project }),
        };
        yield { type: 'tool_call_end', callId: 'dispatch-external' };
        yield { type: 'stop', reason: 'tool_use' };
      } else {
        yield { type: 'text_delta', text: '已记录任务' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield {
        type: 'usage',
        usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      };
    },
  };
  return { project, transport, requests };
}
