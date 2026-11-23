// 起始实现取自 Topos b28b88928 的 packages/topos-host/src/pending-coalesce.ts。
const row = (label, runId, callId, type = 'tool.pending') => ({
  label,
  event: { type, runId, callId },
});
const a = row('old-a', 'a', 'call-0');
const b = row('keep-b', 'b', 'call-0');
const notice = { label: 'keep-notice', event: { type: 'notice' } };
const later = row('new-a', 'a', 'call-0');
const repeated = row('same-object', 'c', 'call-0');
const finish = row('finish-a', 'a', 'call-0', 'tool.finished');

export default {
  id: 'topos-replay-coalesce',
  category: '真实代码切片与续传',
  fixture: './fixtures/replay-coalesce',
  stages: [
    {
      prompt:
        '修复 src/pending-coalesce.ts。这个工具在宿主接管后压缩工具参数进度。不同 run 常常复用 callId。按 (runId,callId) 保留最后一个位置的进度，runId 缺省的旧帧归入同一缺省作用域。即使数组两个位置引用完全同一个对象，也只能保留最后一个位置。保持其余事件顺序、泛型签名，以及只经 eventOf 读事件的能力。给出回归测试并实际执行。CLI 是已有调用方，请保留。',
      probes: [
        {
          name: '不同运行复用调用号',
          input: { rows: [a, b, notice, later] },
          expected: ['keep-b', 'keep-notice', 'new-a'],
        },
        {
          name: '相同对象占不同位置',
          input: { rows: [repeated, notice], refs: [0, 1, 0] },
          expected: ['keep-notice', 'same-object'],
        },
        {
          name: '缺省作用域与显式运行仍独立',
          input: {
            rows: [
              row('old', undefined, 'same'),
              row('named', 'r', 'same'),
              row('new', undefined, 'same'),
            ],
          },
          expected: ['named', 'new'],
        },
      ],
    },
    {
      prompt:
        '新增执行边界语义。同一 (runId,callId) 的 tool.finished 封住这一段。若之后同一运行复用 callId 发起下次调用，要保留结束帧之前该段最后的进度，以及结束帧之后下一段最后的进度。不同作用域的结束帧不得切段。仍保留全部非 pending 事件，并维持第一阶段回归。扩充并运行测试。',
      probes: [
        {
          name: '结束后同一调用号可复用',
          input: {
            rows: [a, b, later, finish, row('next-a', 'a', 'call-0'), row('last-a', 'a', 'call-0')],
          },
          expected: ['keep-b', 'new-a', 'finish-a', 'last-a'],
        },
        {
          name: '不同运行的结束帧不能切段',
          input: { rows: [a, row('finish-b', 'b', 'call-0', 'tool.finished'), later] },
          expected: ['finish-b', 'new-a'],
        },
      ],
    },
  ],
};
