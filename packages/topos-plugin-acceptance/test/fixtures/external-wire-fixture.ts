import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createNodeProcessSupervisor } from '@topos/plugin-local-engines/node';
import type { ProcessLaunch, ProcessSupervisor } from '@topos/plugin-local-engines';

/**
 * 一份用 Node 跑的假 `codex app-server` 脚本放在临时项目目录里；引擎命令名固定是 `codex`，
 * `supervisor()` 把它交给这份脚本。轮次在项目目录出现 `release` 文件之前一直按住，
 * 开跑时写下 `started`，并把收到的这一轮（thread 与正文）追加进 `turns.jsonl`（`receivedTurns` 读回）。
 */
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
    // 引擎这一侧真正收到的每一轮：所在 thread 与正文，用例据它核对投递与续接。
    fs.appendFileSync(controlFile('turns.jsonl'), JSON.stringify({threadId,text:(r.params.input||[]).map(item=>item.text).join('')})+'\\n');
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
  return {
    project,
    /** 引擎这一侧收到过的每一轮，按先后。 */
    async receivedTurns(): Promise<readonly { threadId: string; text: string }[]> {
      const raw = await readFile(path.join(project, 'turns.jsonl'), 'utf8').catch(() => '');
      return raw
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => JSON.parse(line) as { threadId: string; text: string });
    },
    supervisor(): ProcessSupervisor {
      const native = createNodeProcessSupervisor();
      return {
        dispose: () => native.dispose(),
        launch: (options: ProcessLaunch) =>
          native.launch(
            options.command === 'codex' && options.args[0] === 'app-server'
              ? {
                  ...options,
                  command: process.execPath,
                  args: [path.join(project, 'app-server'), ...options.args.slice(1)],
                }
              : options,
          ),
      };
    },
  };
}
