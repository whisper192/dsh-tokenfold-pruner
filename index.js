/**
 * dsh-tokenfold-pruner — tokenfold as the local lossless tool-result compression
 * engine behind the official `ctx.toolResultPruner` service contract, plus a
 * proactive token-budget watcher and a client-visible session projection.
 */

import { z } from 'zod'
import { DEFAULTS, TokenfoldPruner, codePointLength } from './tokenfold-adapter.js'

export { DEFAULTS, TokenfoldPruner, codePointLength, PRUNE_MARKER } from './tokenfold-adapter.js'

export const inject = ['tokenMeter']

export const Config = {
  type: 'object',
  properties: {
    enabled: { type: 'boolean', default: DEFAULTS.enabled },
    thresholdChars: { type: 'integer', minimum: 1, default: DEFAULTS.thresholdChars },
    headChars: { type: 'integer', minimum: 0, default: DEFAULTS.headChars },
    tailChars: { type: 'integer', minimum: 0, default: DEFAULTS.tailChars },
    minChars: { type: 'integer', minimum: 1, default: DEFAULTS.minChars },
    maxInputChars: { type: 'integer', minimum: 1, default: DEFAULTS.maxInputChars },
    preset: { type: 'string', default: DEFAULTS.preset },
    timeoutMs: { type: 'integer', minimum: 1, default: DEFAULTS.timeoutMs },
    maxOutputBytes: { type: 'integer', minimum: 1, default: DEFAULTS.maxOutputBytes },
    foldedRepresentation: { type: 'boolean', default: DEFAULTS.foldedRepresentation },
    fallbackToHeadTail: { type: 'boolean', default: DEFAULTS.fallbackToHeadTail },
    verifyDecode: { type: 'boolean', default: DEFAULTS.verifyDecode },
    cliPath: { type: 'string', default: DEFAULTS.cliPath },
    logStats: { type: 'boolean', default: DEFAULTS.logStats },
    budgetEnabled: { type: 'boolean', default: DEFAULTS.budgetEnabled },
    budgetWatch: { type: 'boolean', default: DEFAULTS.budgetWatch },
    budgetRatio: { type: 'number', default: DEFAULTS.budgetRatio },
    budgetTokens: { type: 'integer', minimum: 0, default: DEFAULTS.budgetTokens },
    budgetFallbackTokens: { type: 'integer', minimum: 1, default: DEFAULTS.budgetFallbackTokens },
  },
  additionalProperties: false,
}

const statsSchema = z.object({
  prunes: z.number().int().nonnegative(),
  replacements: z.number().int().nonnegative(),
  shadowedTokens: z.number().int().nonnegative(),
  charsAfter: z.number().int().nonnegative(),
  lastSeq: z.number().int().nonnegative(),
})

const emptyStats = () => ({
  prunes: 0,
  replacements: 0,
  shadowedTokens: 0,
  charsAfter: 0,
  lastSeq: 0,
})

function projectionDefinition() {
  return {
    key: 'tokenfoldStats',
    stateSchema: statsSchema,
    init: emptyStats,
    apply(state, event) {
      if (event.type === 'compaction/prune') {
        return {
          ...state,
          prunes: state.prunes + 1,
          shadowedTokens: state.shadowedTokens + (event.data?.shadowedTokenCount ?? 0),
          lastSeq: event.seq,
        }
      }
      if (event.type === 'tool/result'
        && event.surfaceOp?.op === 'replace'
        && Array.isArray(event.sourceEventSeqs)
        && event.sourceEventSeqs.length > 0) {
        let charsAfter = 0
        const content = event.data?.message?.content
        if (Array.isArray(content)) {
          for (const block of content) {
            if (block?.type === 'text' && typeof block.text === 'string') {
              charsAfter += codePointLength(block.text)
            }
          }
        }
        return {
          ...state,
          replacements: state.replacements + 1,
          charsAfter: state.charsAfter + charsAfter,
          lastSeq: event.seq,
        }
      }
      return state
    },
    wire: { viewSchema: statsSchema, view: (state) => state, summary: false },
    stateVersion: 1,
  }
}

export function resolveBudget(ctx, config, session) {
  if (config.budgetTokens > 0) return config.budgetTokens
  const pressure = ctx.tokenMeter.contextPressure(session)
  const window = pressure?.contextWindow ?? session?.requestContext?.()?.contextWindow
  if (typeof window === 'number' && window > 0) {
    return Math.floor(window * config.budgetRatio)
  }
  return config.budgetFallbackTokens
}

export function apply(ctx, config = {}) {
  if (config.enabled === false) return
  const pruner = new TokenfoldPruner(ctx, config)
  const provide = typeof ctx.provide === 'function'
    ? ctx.provide.bind(ctx)
    : ctx.reflect.provide.bind(ctx.reflect)
  const disposers = [provide('toolResultPruner', pruner)]

  const projections = ctx.get('sessionProjections')
  if (projections) {
    let handle
    projections.register(projectionDefinition()).then(
      (ready) => { handle = ready },
      (error) => ctx.logger.warn(`dsh-tokenfold-pruner: projection register failed: ${error?.message ?? String(error)}`),
    )
    disposers.push(() => handle?.dispose())
  }

  if (config.budgetEnabled !== false && config.budgetWatch !== false) {
    disposers.push(ctx.on('agent/pre-step', async ({ agent, signal }, next) => {
      if (!signal.aborted) {
        try {
          const budget = resolveBudget(ctx, pruner.config, agent.session)
          const measurement = ctx.tokenMeter.measure(agent.session)
          pruner.stats.lastTokens = measurement.totalTokens
          pruner.stats.lastBudget = budget
          if (measurement.totalTokens >= budget) {
            pruner.stats.budgetHits += 1
            pruner.pruneSession(agent.session)
          }
        } catch (error) {
          ctx.logger.warn(`dsh-tokenfold-pruner: budget check failed: ${error?.message ?? String(error)}`)
        }
      }
      return next()
    }))
  }

  ctx.logger.info(
    `dsh-tokenfold-pruner: ctx.toolResultPruner provided by tokenfold `
    + `(lossless-first, budgetWatch=${config.budgetWatch !== false})`,
  )
  return () => {
    for (const dispose of disposers) dispose()
  }
}

export default apply
