/**
 * Tokenfold-backed replacement for `@deepseek-ai/dsh-compaction-tool-result-pruner`.
 *
 * The engine is lossless-first: over-budget tool-result text is run through the
 * local `tokenfold compress` CLI (balanced/conservative, no retrieval store,
 * no model calls). Only a strictly smaller, still-decodable frame is accepted.
 * When the frame cannot bring the result under `thresholdChars`, the adapter
 * falls back to the official deterministic head/middle/tail cut so the
 * compaction-basic contract (strictly smaller and within threshold) always holds.
 *
 * `pruneSession` reproduces the official replay-safe event protocol verbatim:
 * a `compaction/prune` shadow-price event immediately followed by a
 * `tool/result` surface replacement citing `sourceEventSeqs`.
 */

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** Fixed marker substituted for every removed middle span (official protocol). */
export const PRUNE_MARKER = '\n\n[... tool result middle pruned ...]\n\n'

export const DEFAULTS = Object.freeze({
  enabled: true,
  thresholdChars: 4096,
  headChars: 2048,
  tailChars: 1024,
  minChars: 1024,
  maxInputChars: 1048576,
  preset: 'balanced',
  timeoutMs: 4000,
  maxOutputBytes: 4194304,
  foldedRepresentation: false,
  fallbackToHeadTail: true,
  verifyDecode: false,
  cliPath: '',
  logStats: false,
  budgetEnabled: true,
  budgetWatch: true,
  budgetRatio: 0.25,
  budgetTokens: 0,
  budgetFallbackTokens: 250000,
})

const ALLOWED_PRESETS = new Set(['conservative', 'balanced', 'aggressive'])

/** Count Unicode code points without splitting surrogate pairs. */
export function codePointLength(text) {
  return Array.from(text).length
}

/** Resolve the local CLI entry, avoiding Windows `.cmd` shell quirks. */
export function resolveCli(config) {
  if (config.cliPath) {
    return { command: config.cliPath, argsPrefix: [] }
  }
  const localBin = fileURLToPath(new URL('./node_modules/tokenfold/bin/tokenfold.js', import.meta.url))
  if (existsSync(localBin)) {
    return { command: process.execPath, argsPrefix: [localBin] }
  }
  return { command: 'tokenfold', argsPrefix: [] }
}

function runCli(cli, args, input, config) {
  let result
  try {
    result = spawnSync(cli.command, [...cli.argsPrefix, ...args], {
      input,
      encoding: 'utf8',
      timeout: config.timeoutMs,
      maxBuffer: config.maxOutputBytes,
      windowsHide: true,
      shell: false,
    })
  } catch {
    return null
  }
  if (result.error || result.status !== 0 || result.signal) return null
  return typeof result.stdout === 'string' ? result.stdout : null
}

/** Detect compact JSON so tokenfold can use its structured JSON pipeline. */
function detectFormat(text) {
  const trimmed = text.trimStart()
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      JSON.parse(trimmed)
      return 'json'
    } catch {
      // fall through to plain text
    }
  }
  return 'text'
}

/** Lossless compression of one text block; returns null when it cannot help. */
export function compressText(text, config, cli = resolveCli(config)) {
  const before = codePointLength(text)
  if (before < config.minChars || before > config.maxInputChars) return null
  const preset = ALLOWED_PRESETS.has(config.preset) ? config.preset : DEFAULTS.preset
  const args = [
    'compress',
    '--format', detectFormat(text),
    '--preset', preset,
    '--fidelity', 'lossless',
    '--quiet',
  ]
  if (config.foldedRepresentation) args.push('--representation', 'folded')
  const folded = runCli(cli, args, text, config)
  if (folded === null || folded.length === 0) return null
  const after = codePointLength(folded)
  if (after >= before) return null
  if (config.verifyDecode) {
    const restored = runCli(cli, ['decode', '--from', 'text', '--quiet'], folded, config)
    if (restored === null || restored !== text) return null
  }
  return folded
}

/** Official head/middle/tail pruning, used as a deterministic safety net. */
export function fallbackPruneContent(blocks, config) {
  const totalChars = codePointLengthBlocks(blocks)
  if (totalChars <= config.thresholdChars) return null
  const removedStart = config.headChars
  const removedEnd = totalChars - config.tailChars
  const pruned = []
  let consumed = 0
  let markerInserted = false
  for (const block of blocks) {
    if (block.type !== 'text') {
      pruned.push(block)
      continue
    }
    const points = Array.from(block.text)
    const blockStart = consumed
    const blockEnd = blockStart + points.length
    const headEnd = Math.min(points.length, Math.max(0, removedStart - blockStart))
    const tailStart = Math.min(points.length, Math.max(0, removedEnd - blockStart))
    const intersectsRemoved = blockStart < removedEnd && blockEnd > removedStart
    const marker = intersectsRemoved && !markerInserted ? PRUNE_MARKER : ''
    if (marker.length > 0) markerInserted = true
    const text = points.slice(0, headEnd).join('') + marker + points.slice(tailStart).join('')
    if (text.length > 0) pruned.push({ ...block, text })
    consumed = blockEnd
  }
  if (!markerInserted) return null
  const charsAfter = codePointLengthBlocks(pruned)
  if (charsAfter > config.thresholdChars || charsAfter >= totalChars) return null
  return pruned
}

function codePointLengthBlocks(blocks) {
  let chars = 0
  for (const block of blocks) {
    if (block.type === 'text') chars += codePointLength(block.text)
  }
  return chars
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value
  for (const key of Object.keys(value)) deepFreeze(value[key])
  return Object.freeze(value)
}

/**
 * Cordis service matching the official `ctx.toolResultPruner` contract.
 * Constructed by `apply()` with `{ ctx, config, cli }`.
 */
export class TokenfoldPruner {
  constructor(ctx, config = {}) {
    this.ctx = ctx
    this.config = Object.freeze({ ...DEFAULTS, ...config })
    this.cli = resolveCli(this.config)
    this.stats = {
      tokenfoldApplied: 0,
      fallbackApplied: 0,
      skipped: 0,
      charsSaved: 0,
      pruneCalls: 0,
      budgetHits: 0,
      lastTokens: 0,
      lastBudget: 0,
      lastPrunedAt: 0,
    }
    const emitted = this.config.headChars + codePointLength(PRUNE_MARKER) + this.config.tailChars
    if (emitted > this.config.thresholdChars) {
      throw new Error(
        `dsh-tokenfold-pruner: headChars + marker + tailChars (${emitted}) `
        + `must be at most thresholdChars (${this.config.thresholdChars})`,
      )
    }
  }

  measureContent(blocks) {
    return codePointLengthBlocks(blocks)
  }

  pruneContent(blocks) {
    const totalChars = this.measureContent(blocks)
    if (totalChars <= this.config.thresholdChars) return null

    const folded = blocks.map((block) => {
      if (block.type !== 'text') return block
      const out = compressText(block.text, this.config, this.cli)
      return out === null ? block : { ...block, text: out }
    })
    const foldedChars = this.measureContent(folded)
    if (foldedChars < totalChars && foldedChars <= this.config.thresholdChars) {
      this.stats.tokenfoldApplied += 1
      this.stats.charsSaved += totalChars - foldedChars
      return folded
    }

    if (!this.config.fallbackToHeadTail) {
      this.stats.skipped += 1
      return null
    }
    const fallback = fallbackPruneContent(blocks, this.config)
    if (fallback === null) {
      this.stats.skipped += 1
      return null
    }
    this.stats.fallbackApplied += 1
    this.stats.charsSaved += totalChars - this.measureContent(fallback)
    return fallback
  }

  pruneSession(session) {
    this.stats.pruneCalls += 1
    const candidates = []
    for (const seq of [...session.surface.nodes]) {
      const event = session.eventAt(seq)
      if (event?.type === 'tool/result') candidates.push({ seq, event })
    }

    const pruned = []
    let charsRemoved = 0
    for (const { seq, event } of candidates) {
      const original = session.deriveEventMessage(event)
      const content = this.pruneContent(original.content)
      if (content === null) continue
      const charsBefore = this.measureContent(original.content)
      const charsAfter = this.measureContent(content)
      const message = deepFreeze({ ...original, content })
      session.append('compaction/prune', {
        shadowedRange: { start: seq, end: seq },
        shadowedSeqs: [seq],
        shadowedTokenCount: this.ctx.tokenMeter.estimateMessage(original),
      })
      const replacement = session.append('tool/result', {
        ...event.data,
        message,
      }, {
        surfaceOp: { op: 'replace', startSeq: seq, endSeq: seq },
        sourceEventSeqs: [seq],
      })
      pruned.push({
        originalSeq: seq,
        replacementSeq: replacement.seq,
        callId: event.data.message.source.callId,
        charsBefore,
        charsAfter,
      })
      charsRemoved += charsBefore - charsAfter
    }
    if (pruned.length > 0) {
      this.stats.lastPrunedAt = Date.now()
    }
    if (this.config.logStats && pruned.length > 0) {
      this.ctx.logger.info(
        `tokenfold-pruner: ${pruned.length} results, -${charsRemoved} chars `
        + `(tokenfold=${this.stats.tokenfoldApplied}, fallback=${this.stats.fallbackApplied})`,
      )
    }
    return { pruned, charsRemoved }
  }
}

export default TokenfoldPruner
