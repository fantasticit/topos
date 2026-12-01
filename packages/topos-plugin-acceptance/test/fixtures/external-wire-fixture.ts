import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ModelTransport, ModelStreamChunk, TransportRequest } from '@topos/core';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';
import type { ProcessLaunch } from '@topos/plugin-external-agent';

export async function externalWireFixture(home: string) {
  const project = path.join(home, 'external-project');
  await mkdir(project);
  await writeFile(
    path.join(project, 'app-server'),
    `
const fs = require('node:fs');
const controlFile = name => require('node:path').join(__dirname, name);
const readline = require('node:readline');
const emit = value => process.stdout.write(JSON.stringify(value) + '\\n');
if (process.env.TOPOS_API_KEY) throw new Error('凭证泄漏');
const input=readline.createInterface({input:process.stdin});
let threads=0;
input.on('line', line => {
  const r=JSON.parse(line);
  if(r.method==='model/list') emit({id:r.id,result:{data:[]}});
  if(r.method==='initialize') emit({id:r.id,result:{}});
  // 常驻 app-server 一个进程承载多个 thread：新建各给一个标识（首个仍叫 external-thread），
  // 续接沿用原标识；通知都带 threadId——宿主按它把事件路由回所属会话，不带就无处可投。
  if(r.method==='thread/start') emit({id:r.id,result:{thread:{id:threads++===0?'external-thread':'external-thread-'+threads}}});
  if(r.method==='thread/resume') emit({id:r.id,result:{thread:{id:r.params.threadId}}});
  if(r.method==='turn/start') {
    const threadId=r.params.threadId;
    emit({id:r.id,result:{turn:{id:'external-turn'}}});
    let done=false;
    let retry;
    const finish=()=>{ if(done) return; if(!fs.existsSync(controlFile('release'))) {
      retry=setTimeout(finish,10); return;
    } done=true; if(retry!==undefined) clearTimeout(retry); retry=undefined;
      emit({method:'item/agentMessage/delta',params:{threadId,itemId:'answer',delta:'EXTERNAL_RESULT_PROOF'}});
      emit({method:'turn/completed',params:{threadId,turn:{id:'external-turn',status:'completed'}}});
    };
    input.once('close',()=>{ done=true; if(retry!==undefined) clearTimeout(retry); });
    fs.writeFileSync(controlFile('started'),'started'); finish();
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
      const step = count++;
      if (step === 0) {
        // 外部 Agent 这一组是延迟加载的：先加载，委派工具从下一步起才在表上。
        yield { type: 'tool_call_start', callId: 'load-external', name: 'load_capability' };
        yield {
          type: 'tool_call_input_delta',
          callId: 'load-external',
          partialJson: JSON.stringify({ names: ['external-agent'] }),
        };
        yield { type: 'tool_call_end', callId: 'load-external' };
        yield { type: 'stop', reason: 'tool_use' };
      } else if (step === 1) {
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
  return {
    project,
    transport,
    requests,
    supervisor() {
      const native = createNodeProcessSupervisor();
      return {
        dispose: () => native.dispose(),
        launch: (options: ProcessLaunch) =>
          native.launch(
            options.command === process.execPath && options.args[0] === 'app-server'
              ? { ...options, args: [path.join(project, 'app-server'), ...options.args.slice(1)] }
              : options,
          ),
      };
    },
  };
}
