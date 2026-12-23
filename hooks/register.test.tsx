import { expect, mock, test } from 'claude-code/testing'

const T0 = Date.parse('2026-01-01T10:00:00Z')
const band = (surface: 'terminal' | 'desktop', bodyColumns: number) =>
  ({
    plugin: 'usage-band',
    component: 'AbovePrompt',
    requestId: 'band',
    surface,
    props: { hasSurvey: false, isCollapsed: false, isWorking: true, maxRows: 10, bodyColumns, scroll: { offset: 0, bodyRows: 10 }, view: {} },
  }) as const

test('the band follows a long turn, sheds detail when narrow and zeroes a window that reset', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  let tokens = 120_000
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.register', (_, e) => ({ value: { tool: e.name } }) as never)
  on('session.usage', (_, e) => ({
    value: {
      startedAt: T0,
      context: { tokens, window: 1_000_000, ...(e.breakdown && { breakdown: { autoCompactThreshold: 800_000 } }) },
      rateLimits: [{ kind: 'five_hour', percentUsed: 47, resetsAt: '2026-01-01T12:00:00Z' }, { kind: 'seven_day', percentUsed: 46, resetsAt: '2026-01-05T10:00:00Z' }],
      promptCache: { isWarm: true, ttl: '1h', expiresAt: T0 + 3_600_000 },
    },
  }) as never)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  for (const surface of ['terminal', 'desktop'] as const) {
    const wide = await $.ui.mount(band(surface, 140))
    expect(await wide.find({ type: 'Text', text: /120k\/800k/ })).toBeDefined()
    expect(await wide.find({ type: 'Text', text: /^2h00 · \d\d:\d\d$/ })).toBeDefined()
    expect(await wide.find({ type: 'Text', text: /^4g 0h · \S+ \d\d:\d\d$/ })).toBeDefined()
    if (surface === 'terminal') expect(await wide.find({ type: 'Text', text: /^╋$/ })).toBeDefined()
    await wide.unmount()
    const narrow = await $.ui.mount(band(surface, 30))
    expect(await narrow.find({ type: 'Text', text: /120k\/800k/ })).toBeUndefined()
    expect(await narrow.find({ type: 'Text', text: /47%/ })).toBeDefined()
    await narrow.unmount()
  }

  // No event of the session's: only time passes, as inside a long turn.
  const ui = await $.ui.mount(band('desktop', 140))
  tokens = 264_000
  await clock.advance(10_000)
  expect(await ui.find({ type: 'Text', text: /33%/ })).toBeDefined()
  await clock.advance(2 * 3_600_000)
  expect(await ui.find({ type: 'Text', text: /47%/ })).toBeUndefined()
  expect((await ui.find({ type: 'Svg' }))?.props.alt).toBe('Cache fredda')
  await ui.unmount()
})
