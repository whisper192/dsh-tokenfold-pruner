/**
 * dsh-tokenfold-pruner — tokenfold as the local lossless tool-result compression
 * engine behind the official `ctx.toolResultPruner` service contract.
 */

import { DEFAULTS, TokenfoldPruner } from './tokenfold-adapter.js'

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
  },
  additionalProperties: false,
}

export function apply(ctx, config = {}) {
  if (config.enabled === false) return
  const pruner = new TokenfoldPruner(ctx, config)
  const provide = typeof ctx.provide === 'function'
    ? ctx.provide.bind(ctx)
    : ctx.reflect.provide.bind(ctx.reflect)
  const dispose = provide('toolResultPruner', pruner)
  ctx.logger.info('dsh-tokenfold-pruner: ctx.toolResultPruner provided by tokenfold (lossless-first)')
  return dispose
}

export default apply
