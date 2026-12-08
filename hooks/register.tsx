import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Limit, Usage } from '../types'

const usage = atom({ plugin: 'usage-band', key: 'usage' } as const, null)
const now = atom({ plugin: 'usage-band', key: 'now' } as const, 0)
/** The `resetsAt` of the five-hour window already alerted, so each window alerts once. */
const alerted = atom({ plugin: 'usage-band', key: 'alerted' } as const, '')

/** Alert threshold on the five-hour window, in percent. */
const ALERT_AT = 95

// shortcut: TTL fisso di 1 ora (abbonamento); con l'overage o una API key è 5 minuti, da rendere un'opzione se serve.
const CACHE_TTL_MS = 60 * 60 * 1000

const bar = (pct: number, width = 10) => {
  const full = Math.round((Math.min(pct, 100) / 100) * width)
  return '▰'.repeat(full) + '▱'.repeat(width - full)
}
const tone = (pct: number) => (pct >= 90 ? 'error' : pct >= 70 ? 'warning' : 'success')
const k = (n: number) => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}m` : n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`).padStart(4)
const mins = (ms: number) => (ms >= 3600_000 ? `${Math.floor(ms / 3600_000)}h${String(Math.floor((ms % 3600_000) / 60_000)).padStart(2, '0')}` : `${Math.max(1, Math.ceil(ms / 60_000))}m`)

/** Tra quanto si azzera il limite: ore e minuti entro un giorno, altrimenti il giorno della settimana. */
const resets = (iso: string | undefined, t: number) => {
  if (!iso) return ''.padEnd(7)
  const at = Date.parse(iso)
  if (Number.isNaN(at)) return ''.padEnd(7)
  const left = at - t
  if (left <= 0) return ''.padEnd(7)
  if (left < 86_400_000) return ` ${mins(left).padStart(4)}`
  return ` ${new Date(at).toLocaleDateString('it-IT', { weekday: 'short' }).padStart(4)}`
}

const save = async ($: EngineInterface, ctx: { tokens?: number; window: number; percent?: number }, limits: Limit[]) =>
  update($, usage, (u: Usage | null) => ({
    tokens: ctx.tokens,
    window: ctx.window,
    percent: ctx.percent,
    limits,
    lastAt: u?.lastAt ?? null,
    hit: u?.hit ?? false,
  }))

export const register: Register = on => {
  // Lets the model ask for the rate limits on demand (read fresh, not from the band's cache).
  // The name is not in the generated tool list until the mod has loaded once: hence the cast.
  on('tool.run', { tool: 'mcp__usage-band__rate_limits' as never }, async $ => {
    try {
      const u = await $.session.usage()
      const limits = u.rateLimits.map(l => ({ kind: l.kind, percentUsed: Math.round(l.percentUsed), resetsAt: l.resetsAt }))
      const c = u.context
      const context = { tokens: c.tokens, window: c.window, percentUsed: c.percent === undefined ? undefined : Math.round(c.percent) }
      return { result: JSON.stringify({ context, limits }) }
    } catch (err) {
      return { deny: `usage not available: ${err}` }
    }
  })

  on('session.start', async ($, e, next) => {
    await $.tool.register({
      name: 'rate_limits',
      description: 'Returns this conversation context use (tokens, window, percentUsed) and the plan rate limits: five_hour and seven_day percentUsed and resetsAt (UTC).',
      inputSchema: { type: 'object', properties: {} },
      isReadOnly: true,
      searchHint: 'usage rate limit five hour window percent quota',
    })
    const r = await next(e)
    const u = await $.session.usage()
    await save($, u.context, u.rateLimits)
    await update($, now, () => Date.now())
    // Il conto alla rovescia della cache e dei limiti avanza anche quando la chat è ferma.
    $.clock.every(30_000, () => void update($, now, () => Date.now()))
    return r
  })

  on('session.measure', async ($, e, next) => {
    await save($, e.context, e.rateLimits)
    const five = e.rateLimits.find(l => l.kind === 'five_hour')
    const key = five?.resetsAt ?? 'unknown'
    if (five && five.percentUsed >= ALERT_AT && (await read($, alerted)) !== key) {
      await update($, alerted, () => key)
      const text = `Finestra di 5 ore al ${Math.round(five.percentUsed)}% (si azzera ${five.resetsAt ?? '?'}).`
      // The person: a native notification. The model: a message in this session, read at its next tool round.
      await $.ui.notify(text, { title: 'usage-band' }).catch(() => undefined)
      const id = await $.session.id()
      await $.session
        .send({ to: { sessionId: id }, text: `[usage-band] ${text} Stop starting work, ask live agents for a handoff and write yours.` })
        .catch(() => undefined)
    }
    return next(e)
  })

  // La fine di ogni turno è l'ultima risposta del modello: da lì riparte il TTL della cache.
  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    const t = Date.now()
    if (r.usage) {
      const hit = r.usage.cache_read_input_tokens > 0
      await update($, usage, (u: Usage | null) => (u ? { ...u, lastAt: t, hit } : { window: 0, limits: [], lastAt: t, hit }))
    }
    await update($, now, () => t)
    return r
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const u = await read($, usage)
    if (!u || e.props.hasSurvey) return next(e)
    const t = (await read($, now)) || Date.now()
    const { Box, Button, Text } = $.ui.resolve(e)
    // Le altre mod (ponytail) restano sopra: la nostra riga va in fondo, subito sopra il prompt.
    const below = await next(e)

    const pct = u.percent ?? 0
    const left = u.lastAt === null ? -1 : u.lastAt + CACHE_TTL_MS - t
    const five = u.limits.find(l => l.kind === 'five_hour')
    const week = u.limits.find(l => l.kind === 'seven_day')
    const sep = <Text dimColor> · </Text>
    const limit = (label: string, l: Limit) => (
      <Text>
        <Text dimColor>{label} </Text>
        <Text color={tone(l.percentUsed)}>{bar(l.percentUsed)}</Text>
        <Text> {`${Math.round(l.percentUsed)}%`.padStart(4)}</Text>
        <Text dimColor>{resets(l.resetsAt, t)}</Text>
      </Text>
    )

    return (
      <Box flexDirection="column">
      {below}
      {/* Compatta e allineata a destra (niente space-between: su schermi grandi era troppo spaziata); campi a larghezza fissa: la riga non balla quando cambiano le cifre. */}
      <Box flexDirection="row" width="100%" justifyContent="flex-end">
        <Text>
          <Text dimColor>ctx </Text>
          <Text color={tone(pct)}>{bar(pct)}</Text>
          <Text> {(u.percent === undefined ? '—' : `${pct}%`).padStart(4)}</Text>
          {u.tokens !== undefined && <Text dimColor> {k(u.tokens)}/{k(u.window).trim()}</Text>}
        </Text>
        {five && sep}
        {five && limit('5h', five)}
        {week && sep}
        {week && limit('7g', week)}
        {sep}
        <Text>
          <Text dimColor>cache </Text>
          {left < 0 ? (
            <Text dimColor>○ fredda{' '.repeat(4)}</Text>
          ) : (
            <Text color={left < 5 * 60_000 ? 'warning' : 'success'}>● calda {mins(left).padStart(4)}</Text>
          )}
        </Text>
        {sep}
        {/* Sempre visibile, ma spento (e senza effetto) mentre il modello lavora: compattare a metà turno non ha senso. */}
        <Button
          key="compact"
          label="Compatta"
          hotkey="c"
          dimColor={!!e.props.isWorking}
          onPress={async () => {
            if (e.props.isWorking) return
            $.ui.toast('Compattazione del contesto avviata')
            await $.session.compact()
          }}
        />
      </Box>
      </Box>
    )
  })
}
