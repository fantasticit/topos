import replay from './replay.mjs';

const ledgerInitial = [
  { seq: 4, id: 'b', account: 'red', delta: -3 },
  { seq: 2, id: 'a', account: 'red', delta: 9 },
  { seq: 2, id: 'a', account: 'red', delta: 9 },
  { seq: 1, id: 'z', account: 'blue', delta: 2 },
];
const ledgerReplay = [
  { seq: 6, id: 'c', account: 'red', delta: -2 },
  ledgerInitial[1],
  { seq: 5, id: 'd', account: 'blue', delta: 4 },
];
const ledgerConflict = [
  { seq: 2, id: 'a', account: 'red', delta: 2 },
  { seq: 4, id: 'a', account: 'red', delta: 2 },
];
const healthyLedger = { balances: { red: 6, blue: 2 } };

const delivery = [
  { id: 'ship', needs: ['pack', 'label'] },
  { id: 'pack', needs: ['stock'] },
  { id: 'label', needs: ['stock'] },
  { id: 'stock', needs: [] },
];
const blockedDelivery = [
  { id: 'ready', needs: [] },
  { id: 'trace', needs: ['sync'] },
  { id: 'sync', needs: ['trace'] },
  { id: 'report', needs: ['trace'] },
  { id: 'secure', needs: ['vendor'] },
  { id: 'handoff', needs: ['secure'] },
];

const incident = [
  { id: 'c', ts: 25, service: 'edge', state: 'healthy' },
  { id: 'b', ts: 20, service: 'edge', state: 'down' },
  { id: 'f', ts: 55, service: 'db', state: 'down' },
  { id: 'a', ts: 5, service: 'edge', state: 'healthy' },
  { id: 'b', ts: 20, service: 'edge', state: 'down' },
  { id: 'd', ts: 35, service: 'edge', state: 'down' },
  { id: 'e', ts: 50, service: 'edge', state: 'healthy' },
];

export default [
  replay,
  {
    id: 'ledger-recovery',
    category: '跨阶段数据一致性',
    fixture: './fixtures/ledger',
    stages: [
      {
        prompt:
          '修复这个 Node 项目的账本回放。入口保持 node cli.mjs，通过 stdin 读一个 JSON 请求。events 的字段是 seq、id、account 和整数 delta。乱序输入按 seq 排，完全重复的事件只计一次，同一个 id 的事件字段不同则返回 {"error":"CONFLICT"}。正常返回 {"balances":{账户:净额}}。允许账户名是任意字符串，包括和对象原型同名的键。给项目加可执行回归测试。保持现有入口并实际验证。',
        probes: [
          { name: '乱序、重复和跨账户', input: { events: ledgerInitial }, expected: healthyLedger },
          {
            name: '拒绝冲突事件',
            input: { events: ledgerConflict },
            expected: { error: 'CONFLICT' },
          },
          {
            name: '任意账户名',
            input: {
              events: [
                { seq: 1, id: 'p', account: '__proto__', delta: 2 },
                { seq: 2, id: 'q', account: 'constructor', delta: -4 },
              ],
            },
            expected: {
              balances: Object.fromEntries([
                ['__proto__', 2],
                ['constructor', -4],
              ]),
            },
          },
        ],
      },
      {
        prompt:
          '新增增量回放。请求增加 checkpoint 和可选 emitCheckpoint。checkpoint 的格式为 {"through":已完成最大序号,"balances":{"账户":净额}}。跳过所有 seq <= through 的历史事件，只验收并应用更新部分。结果仍有 balances；emitCheckpoint 为 true 时再加 checkpoint，through 取原边界和本次新增最大序号的较大值。其余前一阶段语义全部保留，包括无 checkpoint 的调用及冲突判定。更新测试并验证。',
        probes: [
          {
            name: '从快照续跑含重发的乱序批次',
            input: {
              events: ledgerReplay,
              checkpoint: { through: 4, balances: healthyLedger.balances },
              emitCheckpoint: true,
            },
            expected: {
              balances: { red: 4, blue: 6 },
              checkpoint: { through: 6, balances: { red: 4, blue: 6 } },
            },
          },
          {
            name: '空增量不倒退',
            input: {
              events: ledgerInitial,
              checkpoint: { through: 9, balances: { red: 77 } },
              emitCheckpoint: true,
            },
            expected: { balances: { red: 77 }, checkpoint: { through: 9, balances: { red: 77 } } },
          },
        ],
      },
    ],
  },
  {
    id: 'delivery-planner',
    category: '依赖图与故障降级',
    fixture: './fixtures/delivery',
    stages: [
      {
        prompt:
          '修复交付编排器。CLI 继续从 stdin 读 JSON。jobs 是 {id, needs:string[]}；completed 是已经完成的 ID。输出 {"order":[...]}。只安排未完成任务，依赖先于任务，同一时刻可执行的任务取字典序最小的 ID。遇到缺失依赖或环，仍返回能交付的任务。不要新增第三方依赖。添加可执行回归测试。',
        probes: [
          {
            name: '菱形依赖和稳定排序',
            input: { jobs: delivery },
            expected: { order: ['stock', 'label', 'pack', 'ship'] },
          },
          {
            name: '已完成的外部依赖可满足',
            input: {
              jobs: delivery.filter((job) => job.id !== 'stock'),
              completed: ['stock', 'pack'],
            },
            expected: { order: ['label', 'ship'] },
          },
          {
            name: '局部图坏掉仍交付独立任务',
            input: { jobs: blockedDelivery },
            expected: { order: ['ready'] },
          },
        ],
      },
      {
        prompt:
          '添加可选 explain:true。原有 order 保持，新加 blocked 对象，键为不能交付的未完成任务。缺失直接依赖的理由是 "missing"，位于依赖环内的是 "cycle"，其他被阻塞下游的是 "dependency"。若同时符合前两种，优先 missing。已经完成的任务无需报告。原默认输出仍只有 order。更新回归测试并验证。',
        probes: [
          {
            name: '拆分直接缺失、环和下游',
            input: { jobs: blockedDelivery, explain: true },
            expected: {
              order: ['ready'],
              blocked: {
                trace: 'cycle',
                sync: 'cycle',
                report: 'dependency',
                secure: 'missing',
                handoff: 'dependency',
              },
            },
          },
          {
            name: '已完成断开环且兼顾自环',
            input: {
              jobs: [
                { id: 'm', needs: ['n'] },
                { id: 'n', needs: ['m'] },
                { id: 'p', needs: ['p'] },
              ],
              completed: ['n'],
              explain: true,
            },
            expected: { order: ['m'], blocked: { p: 'cycle' } },
          },
        ],
      },
    ],
  },
  {
    id: 'incident-timeline',
    category: '多源日志与可验证产物',
    fixture: './fixtures/incident',
    stages: [
      {
        prompt:
          '把这个统计脚本改为故障复盘。stdin JSON 为 {rows:[{id,ts,service,state}], since,until}，ts/since/until 均为整数。state 只会是 healthy 或 down。按事件 id 去除完全重复记录，按 ts 升序，同 ts 按 id 升序。每个服务从 healthy 开始，窗口前的事件用于计算窗口开始状态。输出 {"services":[{"service":服务名,"downtime":窗口内累计停机时长,"incidents":与半开窗口 [since,until) 有正长度交集的停机区间数}]}，包括输入里的全部服务，按服务名排序。CLI 仍输出单个 JSON，添加可执行回归测试。',
        probes: [
          {
            name: '跨窗口边界、重复和未恢复事件',
            input: { rows: incident, since: 22, until: 60 },
            expected: {
              services: [
                { service: 'db', downtime: 5, incidents: 1 },
                { service: 'edge', downtime: 18, incidents: 2 },
              ],
            },
          },
          {
            name: '同时间稳定排序，排除零长度区间',
            input: {
              rows: [
                { id: 'b', ts: 3, service: 'a', state: 'healthy' },
                { id: 'a', ts: 3, service: 'a', state: 'down' },
              ],
              since: 0,
              until: 10,
            },
            expected: { services: [{ service: 'a', downtime: 0, incidents: 0 }] },
          },
        ],
      },
      {
        prompt:
          '支持可选 reportPath。如果提供，额外写一份供复盘导入的 CSV，首行 service,downtime,incidents，行与 JSON 保持相同顺序和数值。按 CSV 规则正确写入包含逗号、双引号和换行的服务名，使用 LF 和一个结尾换行。已存在的文件可覆盖。stdout 继续输出相同 JSON，保留第一阶段所有行为。更新测试并验证。',
        probes: [
          {
            name: '带逗号、引号的 CSV 与 JSON 一致',
            input: {
              rows: [{ id: 'x', ts: 4, service: 'db,"west"', state: 'down' }],
              since: 0,
              until: 10,
              reportPath: 'incident.csv',
            },
            expected: { services: [{ service: 'db,"west"', downtime: 6, incidents: 1 }] },
            files: { 'incident.csv': 'service,downtime,incidents\n"db,""west""",6,1\n' },
          },
        ],
      },
    ],
  },
];
