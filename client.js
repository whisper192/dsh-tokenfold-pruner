window.__ModuleLoader__.load({
  id: 'dsh-tokenfold-pruner',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const ID = 'dsh-tokenfold-pruner'

    function translate(ctx, key, fallback) {
      try {
        const t = ctx.locale?.bind?.('dsh-tokenfold-pruner')
        const value = t?.(key)
        return typeof value === 'string' && value !== key ? value : fallback
      } catch {
        return fallback
      }
    }

    function formatTokens(n) {
      if (typeof n !== 'number' || !Number.isFinite(n)) return '—'
      if (n >= 1000) return (n / 1000).toFixed(1) + 'K'
      return String(n)
    }

    function Chip(props) {
      const stats = props.useProjection?.('tokenfoldStats')
      const session = props.useSession?.()
      const pressure = session?.contextPressure
      const tokens = pressure?.projectedTokens ?? pressure?.pressureTokens
      const window = pressure?.contextWindow
      const pct = typeof tokens === 'number' && typeof window === 'number' && window > 0
        ? Math.round((tokens / window) * 100)
        : null
      const saved = stats?.shadowedTokens ?? 0
      const label = translate(props.localeCtx, 'chip.label', 'Tokenfold')
      const open = () => props.openTab?.(ID)
      return h('button', {
        type: 'button',
        title: translate(props.localeCtx, 'chip.title', 'Open Tokenfold compression panel'),
        onClick: open,
        style: {
          display: 'inline-flex', alignItems: 'center', gap: 6,
          padding: '3px 9px', borderRadius: 999,
          border: '1px solid var(--dsw-alias-border-default, rgba(128,128,128,0.35))',
          background: 'var(--dsw-alias-bg-soft, rgba(128,128,128,0.12))',
          color: 'var(--dsw-alias-fg-default, inherit)',
          fontSize: 11, lineHeight: '16px', cursor: 'pointer',
        },
      },
        h('span', { 'aria-hidden': true }, '≋'),
        h('span', null, label),
        saved > 0 ? h('span', { style: { opacity: 0.75 } }, '-' + formatTokens(saved)) : null,
        pct !== null ? h('span', { style: { opacity: 0.65 } }, pct + '%') : null,
      )
    }

    function TabTitle(props) {
      return h('span', null, translate(props.localeCtx, 'tab.title', 'Tokenfold'))
    }

    function Row(props) {
      return h('div', {
        style: {
          display: 'flex', justifyContent: 'space-between', gap: 12,
          padding: '8px 0', borderBottom: '1px solid var(--dsw-alias-border-subtle, rgba(128,128,128,0.2))',
          fontSize: 13,
        },
      },
        h('span', { style: { opacity: 0.8 } }, props.label),
        h('strong', null, props.value),
      )
    }

    function StatsPanel(props) {
      const stats = props.useProjection?.('tokenfoldStats')
      const session = props.useSession?.()
      const pressure = session?.contextPressure
      const tokens = pressure?.projectedTokens ?? pressure?.pressureTokens
      const window = pressure?.contextWindow
      const pct = typeof tokens === 'number' && typeof window === 'number' && window > 0
        ? Math.round((tokens / window) * 100)
        : null
      return h('div', {
        style: { padding: '16px 18px', overflowY: 'auto', fontFamily: 'var(--dsw-alias-font-sans, inherit)' },
      },
        h('h3', { style: { margin: '0 0 4px', fontSize: 15 } },
          translate(props.localeCtx, 'panel.title', 'Tokenfold 工具结果压缩')),
        h('p', { style: { margin: '0 0 16px', fontSize: 12, opacity: 0.72 } },
          translate(props.localeCtx, 'panel.description', '会话压力达到窗口 25% 时启动无损工具结果折叠与会话级摘要压缩。')),
        h(Row, { label: translate(props.localeCtx, 'panel.tokens', '当前上下文'), value: formatTokens(tokens) + (pct !== null ? ' (' + pct + '%)' : '') }),
        h(Row, { label: translate(props.localeCtx, 'panel.window', '模型窗口'), value: formatTokens(window) }),
        h(Row, { label: translate(props.localeCtx, 'panel.prunes', '压缩触发次数'), value: String(stats?.prunes ?? 0) }),
        h(Row, { label: translate(props.localeCtx, 'panel.replacements', '工具结果替换次数'), value: String(stats?.replacements ?? 0) }),
        h(Row, { label: translate(props.localeCtx, 'panel.shadowed', '影射 token 合计'), value: formatTokens(stats?.shadowedTokens ?? 0) }),
        h(Row, { label: translate(props.localeCtx, 'panel.charsAfter', '替换后字符合计'), value: formatTokens(stats?.charsAfter ?? 0) }),
        h(Row, { label: translate(props.localeCtx, 'panel.lastSeq', '最后事件 seq'), value: String(stats?.lastSeq ?? 0) }),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const tr = (key, fallback) => translate(ctx, key, fallback)
        const localeCtx = { localeCtx: ctx }
        const right = ctx.get('sidebarRight')

        const tabs = ctx.get('sidebarRightTabs')
        if (tabs?.register) {
          try {
            tabs.register({
              id: ID,
              kind: ID,
              title: () => tr('tab.title', 'Tokenfold'),
            })
          } catch (error) {
            console.error('dsh-tokenfold-pruner: tab type registration failed', error)
          }
        }

        const registrations = [
          [ID + '-pane', 'sidebar.right.pane.tab', { key: ID, locale: ID },
            (props) => h(StatsPanel, { ...props, ...localeCtx })],
          [ID + '-title', 'sidebar.right.pane.tab.title', { key: ID, locale: ID },
            (props) => h(TabTitle, { ...props, ...localeCtx })],
          [ID + '-chip', 'conversation.input.overlay', {
            id: ID + '-chip', order: 10, locale: ID,
            inject: () => ({ openTab: (kind) => right?.openTab?.(kind) }),
          }, (props) => h(Chip, { ...props, ...localeCtx })],
        ]
        for (const [injectId, name, options, component] of registrations) {
          try {
            ctx.slots.inject(injectId, () => ctx.slots.register({ name, ...options }, component))
          } catch (error) {
            console.error('dsh-tokenfold-pruner: slot registration failed', injectId, error)
          }
        }
      },
    }
  },
})
