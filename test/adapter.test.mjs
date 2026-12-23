import assert from 'node:assert/strict'
import { DEFAULTS, PRUNE_MARKER, TokenfoldPruner, codePointLength } from '../tokenfold-adapter.js'

function makePruner(overrides = {}) {
  const ctx = {
    tokenMeter: { estimateMessage: (m) => Math.ceil(codePointLength(m.content.map(b => b.text ?? '').join('')) / 4) },
    logger: { info: () => {} },
  }
  return new TokenfoldPruner(ctx, { thresholdChars: 512, headChars: 256, tailChars: 64, ...overrides })
}

function mockSession(toolText) {
  const events = []
  const original = {
    role: 'tool',
    content: [{ type: 'text', text: toolText }],
    source: { kind: 'tool', callId: 'call-1' },
    toolCallId: 'call-1',
  }
  events.push({
    type: 'tool/result', seq: 1, time: Date.now(),
    data: { turn: 1, step: 1, message: original },
  })
  return {
    surface: { nodes: [1] },
    eventAt: (seq) => events.find(e => e.seq === seq),
    deriveEventMessage: (event) => event.data.message,
    append: (type, data, opts) => {
      const event = { type, seq: events.length + 1, time: Date.now(), data, ...(opts ?? {}) }
      events.push(event)
      return event
    },
    events,
  }
}

// 1. Short output is untouched.
{
  const pruner = makePruner()
  assert.equal(pruner.pruneContent([{ type: 'text', text: 'ok' }]), null)
}

// 2. Repetitive over-threshold log is folded losslessly by tokenfold.
{
  const pruner = makePruner({ thresholdChars: 1200 })
  const log = Array.from({ length: 120 }, (_, i) =>
    `worker dispatch complete request=${i} status=200 duration_ms=38 source=internal`).join('\n')
  const result = pruner.pruneContent([{ type: 'text', text: log }])
  assert.ok(result, 'expected a replacement')
  assert.ok(codePointLength(result[0].text) < codePointLength(log))
  assert.ok(codePointLength(result[0].text) <= pruner.config.thresholdChars)
  assert.equal(pruner.stats.tokenfoldApplied, 1)
}

// 2b. Tokenfold reduces but cannot reach threshold -> official head/middle/tail fallback.
{
  const pruner = makePruner({ thresholdChars: 512 })
  const log = Array.from({ length: 120 }, (_, i) =>
    `worker dispatch complete request=${i} status=200 duration_ms=38 source=internal`).join('\n')
  const result = pruner.pruneContent([{ type: 'text', text: log }])
  assert.ok(result)
  assert.ok(result[0].text.includes(PRUNE_MARKER))
  assert.equal(pruner.stats.fallbackApplied, 1)
}

// 3. Non-repetitive prose falls back to official head/middle/tail.
{
  const pruner = makePruner()
  const prose = Array.from({ length: 300 }, (_, i) => `unique-token-${i}-${Math.random().toString(36).slice(2)}`).join(' ')
  const result = pruner.pruneContent([{ type: 'text', text: prose }])
  assert.ok(result)
  assert.ok(result[0].text.includes(PRUNE_MARKER))
  assert.equal(pruner.stats.fallbackApplied, 1)
}

// 4. pruneSession writes the replay-safe shadow-price + replace pair.
{
  const pruner = makePruner()
  const log = Array.from({ length: 120 }, (_, i) =>
    `worker dispatch complete request=${i} status=200 duration_ms=38 source=internal`).join('\n')
  const session = mockSession(log)
  const res = pruner.pruneSession(session)
  assert.equal(res.pruned.length, 1)
  assert.equal(res.pruned[0].originalSeq, 1)
  assert.equal(res.pruned[0].callId, 'call-1')
  assert.ok(res.charsRemoved > 0)
  assert.equal(session.events[1].type, 'compaction/prune')
  assert.deepEqual(session.events[1].data.shadowedSeqs, [1])
  assert.ok(session.events[1].data.shadowedTokenCount > 0)
  assert.equal(session.events[2].type, 'tool/result')
  assert.deepEqual(session.events[2].surfaceOp, { op: 'replace', startSeq: 1, endSeq: 1 })
  assert.deepEqual(session.events[2].sourceEventSeqs, [1])
  assert.equal(session.events[2].data.turn, 1)
  assert.equal(Object.isFrozen(session.events[2].data.message), true)
}

// 5. Rich blocks keep their order.
{
  const pruner = makePruner()
  const log = Array.from({ length: 120 }, (_, i) => `row ${i} status=200 duration_ms=38 source=internal`).join('\n')
  const blocks = [{ type: 'text', text: log }, { type: 'image', attachment: { attachmentId: 'a1' } }]
  const result = pruner.pruneContent(blocks)
  assert.equal(result.length, 2)
  assert.equal(result[1].type, 'image')
}

console.log('ALL_TESTS_PASSED', JSON.stringify(makePruner().stats))
