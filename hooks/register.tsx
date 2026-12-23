import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Limit, Usage } from '../types'

const usage = atom({ plugin: 'usage-band', key: 'usage' } as const, null)
const now = atom({ plugin: 'usage-band', key: 'now' } as const, 0)
/** The `resetsAt` of the five-hour window already alerted, so each window alerts once. */
const alerted = atom({ plugin: 'usage-band', key: 'alerted' } as const, '')

/** The plan's windows: how each is named, wide and narrow; `ms`, its length, only where the elapsed time is marked. */
const WINDOWS = [
  { kind: 'five_hour', name: '5 ore', short: '5h', ms: undefined },
  { kind: 'seven_day', name: '7g', short: '7g', ms: 7 * 86_400_000 },
]

/** Alert threshold on the five-hour window, in percent. */
const ALERT_AT = 95

/** Whether the cache is kept alive, and how many renewals in a row went without the person writing. */
const keep = atom({ plugin: 'usage-band', key: 'keep' } as const, { isOn: false, count: 0 })

/**
 * Per cache lifetime: how long before the expiry it is renewed, and after how many renewals in a row it stops.
 * A renewal reads the context at a tenth of the price, a cold restart writes it again at 1.25 (5m) or 2 times (1h):
 * the caps stay well under the point where keeping it alive costs more than letting it go.
 */
const KEEP = {
  '5m': { ttl: 5 * 60_000, before: 60_000, max: 8 },
  '1h': { ttl: 3600_000, before: 3 * 60_000, max: 8 },
}

/** How often the figures are read again: long turns raise no event until they end. */
const REFRESH_MS = 10_000

const tone = (pct: number) => (pct >= 90 ? 'error' : pct >= 70 ? 'warning' : 'suggestion')
const k = (n: number) => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}m` : n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`)
const mins = (ms: number) => (ms >= 3600_000 ? `${Math.floor(ms / 3600_000)}h${String(Math.floor((ms % 3600_000) / 60_000)).padStart(2, '0')}` : `${Math.max(1, Math.ceil(ms / 60_000))}m`)

/** Quando si azzera il limite, dal testo più lungo al più corto: «2h11 · 05:00», «5g 8h · lun 09:00». */
const resets = (iso: string | undefined, t: number) => {
  const at = Date.parse(iso ?? '')
  if (!(at > t)) return []
  const left = at - t
  const date = new Date(at)
  const time = date.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })
  if (left < 86_400_000) return [`${mins(left)} · ${time}`, mins(left)]
  const day = date.toLocaleDateString('it-IT', { weekday: 'short' })
  const hours = Math.floor(left / 3600_000)
  return [`${Math.floor(hours / 24)}g ${hours % 24}h · ${day} ${time}`, `${day} ${time}`, day]
}

/** The tokens at which the conversation compacts by itself, or the window when that is off. Estimated locally, no request. */
const readCompactAt = async ($: EngineInterface) => {
  const { context } = await $.session.usage({ breakdown: 'summary' })
  return context.breakdown?.autoCompactThreshold ?? context.breakdown?.rawMaxTokens
}

let isRenewing = false

/** Reads the conversation's cache once, which restarts its lifetime: one token of answer, nothing added to the chat. */
const renew = async ($: EngineInterface) => {
  const ttl = (await read($, usage))?.ttl
  if (isRenewing || !ttl) return
  isRenewing = true
  try {
    const t = await $.clock.now()
    const prompt = 'Reply only: ok'
    // Cut at one token the reply may be empty: what counts is what was read from the cache.
    let { usage: cost } = await $.model.complete({ from: {}, prompt, maxTokens: 1 }).catch(() => ({ usage: undefined }))
    if (!cost?.cache_read_input_tokens && !cost?.cache_creation_input_tokens) {
      // A model that refuses so low a cap: the same request with no cap.
      const reply = await $.model.fork({ prompt })
      cost = 'usage' in reply ? reply.usage : undefined
    }
    if (cost?.cache_read_input_tokens) {
      await update($, usage, (u: Usage | null) => u && { ...u, cacheExpiresAt: t + KEEP[ttl].ttl, renewedUntil: t + KEEP[ttl].ttl })
      const { count } = await update($, keep, old => ({ ...old, count: old.count + 1 }))
      $.ui.toast(`Cache rinnovata: ${k(cost.cache_read_input_tokens)} token riletti, ${cost.output_tokens} scritti (${count}/${KEEP[ttl].max})`)
    } else if (cost?.cache_creation_input_tokens) {
      await update($, keep, () => ({ isOn: false, count: 0 }))
      $.ui.toast('La cache era già persa: ho smesso di tenerla viva')
    } else {
      $.ui.toast('Rinnovo della cache non riuscito')
    }
  } finally {
    isRenewing = false
  }
}

/** Renews when the expiry is near. A cold cache is left alone: warming it again would cost the whole context. */
const keepAlive = async ($: EngineInterface, t: number) => {
  const { isOn, count } = await read($, keep)
  const u = await read($, usage)
  if (!isOn || !u?.ttl) return
  const left = (u.cacheExpiresAt ?? 0) - t
  if (left <= 0 || left > KEEP[u.ttl].before) return
  if (count < KEEP[u.ttl].max) return renew($)
  await update($, keep, () => ({ isOn: false, count: 0 }))
  $.ui.toast('Non scrivi da un po’: ho smesso di tenere viva la cache')
}

/** Reads the live figures (free, no request), redraws the band and alerts once per five-hour window. */
const refresh = async ($: EngineInterface, compactAt?: number) => {
  const u = await $.session.usage()
  const t = await $.clock.now()
  await update($, usage, (old: Usage | null) => ({
    tokens: u.context.tokens,
    window: u.context.window,
    compactAt: compactAt ?? old?.compactAt,
    limits: u.rateLimits,
    ttl: u.promptCache?.ttl,
    // The engine may not count our renewals: the later of the two holds. Without a cache (a compaction) neither does.
    cacheExpiresAt: u.promptCache?.expiresAt && Math.max(u.promptCache.expiresAt, old?.renewedUntil ?? 0),
    renewedUntil: old?.renewedUntil,
  }))
  await update($, now, () => t)
  await keepAlive($, t)

  const five = u.rateLimits.find(l => l.kind === 'five_hour')
  const key = five?.resetsAt ?? 'unknown'
  if (!five || five.percentUsed < ALERT_AT || Date.parse(key) <= t || (await read($, alerted)) === key) return
  await update($, alerted, () => key)
  const text = `Finestra di 5 ore al ${Math.round(five.percentUsed)}% (si azzera ${five.resetsAt ?? '?'}).`
  // The person: a native notification. The model: a message in this session, read at its next tool round.
  await $.ui.notify(text, { title: 'usage-band' }).catch(() => undefined)
  const id = await $.session.id()
  await $.session
    .send({ to: { sessionId: id }, text: `[usage-band] ${text} Stop starting work, ask live agents for a handoff and write yours.` })
    .catch(() => undefined)
}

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
    await refresh($, await readCompactAt($).catch(() => undefined))
    $.clock.every(REFRESH_MS, () => void refresh($).catch(() => undefined))
    return r
  })

  on('session.measure', async ($, e, next) => {
    await refresh($, await readCompactAt($).catch(() => undefined))
    return next(e)
  })

  // The person is back: the count of renewals in a row starts over.
  on('prompt.submit', async ($, e, next) => {
    await update($, keep, old => ({ ...old, count: 0 }))
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const u = await read($, usage)
    if (!u || e.props.hasSurvey) return next(e)
    const t = await read($, now)
    const { Box, Button, Text } = $.ui.resolve(e)
    // Le altre mod (ponytail) restano sopra: la nostra riga va in fondo, subito sopra il prompt.
    const below = await next(e)

    // 100% = il punto in cui parte il compact, non la finestra intera del modello.
    const full = u.compactAt ?? u.window
    const used = u.tokens === undefined ? undefined : (u.tokens / full) * 100
    const meters = [
      { name: 'Contesto', short: 'ctx', percent: used, extras: u.tokens === undefined ? [] : [`${k(u.tokens)}/${k(full)}`], time: undefined as number | undefined },
      ...WINDOWS.flatMap(w => {
        const l = u.limits.find(x => x.kind === w.kind)
        if (!l) return []
        const at = Date.parse(l.resetsAt ?? '')
        // Finestra già azzerata: la percentuale letta prima non vale più.
        const isOver = at <= t
        const time = w.ms && at > t ? Math.max(0, Math.min(100, Math.round(100 - ((at - t) / w.ms) * 100))) : undefined
        return [{ name: w.name, short: w.short, percent: isOver ? 0 : l.percentUsed, extras: resets(l.resetsAt, t), time }]
      }),
    ]

    // Sempre una riga sola: la settimana conta meno, quindi è più corta, e sotto le 45 colonne sparisce.
    const cols = e.props.bodyColumns
    const shown = cols < 45 ? meters.filter(m => m.short !== '7g') : meters
    const room = cols - 20 - 2 * (shown.length - 1)
    const week = Math.max(7, Math.min(26, Math.floor(room * 0.22)))
    const hasWeek = shown.some(m => m.short === '7g')
    const wide = Math.max(7, Math.floor((room - (hasWeek ? week : 0)) / Math.max(1, shown.length - (hasWeek ? 1 : 0))))

    /** Linea sottile = il totale, linea spessa = il consumo, tacca (solo settimana) = quanto tempo è passato. */
    const line = (pct: number, width: number, time?: number) => {
      if (e.surface === 'terminal') {
        const fill = Math.round((pct / 100) * width)
        const mark = time === undefined ? -1 : Math.min(width - 1, Math.round((time / 100) * width))
        const part = (from: number, to: number) => (
          <Text>
            <Text color={tone(pct)}>{'━'.repeat(Math.max(0, Math.min(fill, to) - from))}</Text>
            <Text dimColor>{'─'.repeat(Math.max(0, to - Math.max(fill, from)))}</Text>
          </Text>
        )
        if (mark < 0) return part(0, width)
        return (
          <Text>
            {part(0, mark)}
            <Text>╋</Text>
            {part(mark + 1, width)}
          </Text>
        )
      }
      const mark = time ?? pct
      const thick = (w: number) => w > 0 && <Box width={`${w}%`} height={0.25} backgroundColor={tone(pct)} />
      return (
        <Box width="100%" height={0.6} alignItems="center">
          {thick(Math.min(pct, mark))}
          {mark > pct && <Box width={`${mark - pct}%`} height={0.08} backgroundColor="promptBorder" />}
          {time !== undefined && <Box width={0.25} flexShrink={0} height={0.6} backgroundColor="text" />}
          {thick(pct - mark)}
          <Box flexGrow={1} height={0.08} backgroundColor="promptBorder" />
        </Box>
      )
    }
    // 7 = la percentuale più lunga («100%») e gli spazi.
    const isLong = shown.every(m => m.short === '7g' || m.name.length + (m.extras.at(-1)?.length ?? 0) + 7 <= wide)
    const meter = (m: (typeof meters)[number]) => {
      const isWeek = m.short === '7g'
      const width = isWeek ? week : wide
      const pct = Math.round(Math.max(0, Math.min(m.percent ?? 0, 100)))
      const value = m.percent === undefined ? '—' : `${Math.round(m.percent)}%`
      const label = isLong ? m.name : m.short
      const extra = m.extras.find(x => label.length + value.length + x.length + 3 <= width)
      return (
        <Box key={m.short} flexDirection="column" width={e.surface === 'terminal' || isWeek ? width : '100%'} flexShrink={isWeek ? 0 : 1} minWidth={0}>
          <Box justifyContent="space-between">
            <Box gap={1}>
              <Text dimColor>{label}</Text>
              <Text bold color={pct >= 70 ? tone(pct) : undefined}>{value}</Text>
            </Box>
            {extra && <Text dimColor>{extra}</Text>}
          </Box>
          {line(pct, width, m.time)}
        </Box>
      )
    }
    const left = Math.max(0, (u.cacheExpiresAt ?? 0) - t)
    const { isOn } = await read($, keep)

    /** Minuti di cache rimasti, in un cerchio che si svuota passando dal verde al rosso. */
    const ring = () => {
      const share = u.ttl ? Math.min(1, left / KEEP[u.ttl].ttl) : 0
      const minutes = Math.ceil(left / 60_000)
      if (e.surface === 'terminal') {
        const color = share > 0.5 ? 'success' : share > 0.2 ? 'warning' : 'error'
        return <Text color={left ? color : 'inactive'}>{'○◔◑◕●'[Math.ceil(share * 4)]} {minutes}</Text>
      }
      const { Svg } = $.ui.resolve(e)
      const color = left ? `hsl(${Math.round(share * 140)}, 60%, 45%)` : '#888888'
      const around = 2 * Math.PI * 12
      return (
        <Svg
          width={28}
          height={28}
          alt={left ? `Cache calda ancora per ${minutes} minuti` : 'Cache fredda'}
          source={`<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28"><circle cx="14" cy="14" r="12" fill="none" stroke="#888888" stroke-opacity="0.3" stroke-width="1.5"/><circle cx="14" cy="14" r="12" fill="none" stroke="${color}" stroke-width="3" stroke-dasharray="${(share * around).toFixed(2)} ${around.toFixed(2)}" transform="rotate(-90 14 14)"/><text x="14" y="17.8" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" font-weight="600" fill="${color}">${minutes}</text></svg>`}
        />
      )
    }

    return (
      <Box flexDirection="column">
      {below}
      <Box width="100%" columnGap={2} alignItems="center">
        <Box flexGrow={1} flexShrink={1} minWidth={0} columnGap={2}>
          {shown.map(meter)}
        </Box>
        <Box flexShrink={0} columnGap={1} alignItems="center">
        {ring()}
        <Button
          key="keep"
          label={isOn ? 'Smetti di tenere viva la cache' : 'Tieni viva la cache'}
          variant={isOn ? 'primary' : 'secondary'}
          onPress={async () => {
            const state = await update($, keep, old => ({ isOn: !old.isOn, count: 0 }))
            $.ui.toast(state.isOn ? 'Tengo viva la cache: la rinnovo poco prima che scada' : 'Non tengo più viva la cache')
          }}
        >
          {isOn ? '♥' : '♡'}
        </Button>
        {/* Sempre visibile, ma spento (e senza effetto) mentre il modello lavora: compattare a metà turno non ha senso. */}
        <Button
          key="compact"
          label="Compatta la conversazione"
          dimColor={!!e.props.isWorking}
          onPress={async () => {
            if (e.props.isWorking) return
            $.ui.toast('Compattazione del contesto avviata')
            await $.session.compact()
          }}
        >
          ⇲
        </Button>
        </Box>
      </Box>
      </Box>
    )
  })
}
