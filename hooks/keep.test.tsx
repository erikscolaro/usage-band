import { expect, mock, test } from 'claude-code/testing'

const T0 = Date.parse('2026-01-01T10:00:00Z')
const MIN = 60_000
const NONE = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
const BAND = {
  plugin: 'usage-band',
  component: 'AbovePrompt',
  requestId: 'band',
  surface: 'desktop',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 140, scroll: { offset: 0, bodyRows: 10 }, view: {} },
} as const

/** A session whose cache expires an hour after T0; `answer` is what each renewal's request comes back with. */
const start = async ($: any, on: any, answer: { usage: typeof NONE }) => {
  const clock = mock.clock(on, { now: T0 })
  const seen = { asks: [] as any[], toasts: [] as string[] }
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('tool.register', (_: any, e: any) => ({ value: { tool: e.name } }))
  on('ui.toast', (_: any, e: any) => (seen.toasts.push(e.text), { value: undefined }))
  on('model.complete', (_: any, e: any) => (seen.asks.push(e), { value: { isAnswered: false, reason: 'empty-reply', ...answer } }))
  on('session.usage', () => ({
    value: { startedAt: T0, context: { tokens: 1000, window: 1_000_000 }, rateLimits: [], promptCache: { isWarm: true, ttl: '1h', expiresAt: T0 + 60 * MIN } },
  }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount(BAND)
  return { clock, seen, ui }
}

test('off, it never asks the model', async ($, on) => {
  const { clock, seen, ui } = await start($, on, { usage: { ...NONE, cache_read_input_tokens: 1000 } })
  await clock.advance(61 * MIN)
  expect(seen.asks.length).toBe(0)
  await ui.unmount()
})

test('on, it renews once near the expiry, with one token, and stops at the cap', async ($, on) => {
  const { clock, seen, ui } = await start($, on, { usage: { ...NONE, output_tokens: 1, cache_read_input_tokens: 1000 } })
  await ui.press({ key: 'keep' })
  await clock.advance(56 * MIN)
  expect(seen.asks.length).toBe(0)
  await clock.advance(2 * MIN)
  expect(seen.asks.length).toBe(1)
  expect(seen.asks[0].maxTokens).toBe(1)
  await clock.advance(12 * 60 * MIN)
  expect(seen.asks.length).toBe(8)
  expect((await ui.find({ key: 'keep' }))?.props.label).toBe('Tieni viva la cache')
  await ui.unmount()
})

test('a renewal that had to write the cache again turns it off', async ($, on) => {
  const { clock, seen, ui } = await start($, on, { usage: { ...NONE, cache_creation_input_tokens: 1000 } })
  await ui.press({ key: 'keep' })
  await clock.advance(59 * MIN)
  expect(seen.asks.length).toBe(1)
  expect((await ui.find({ key: 'keep' }))?.props.label).toBe('Tieni viva la cache')
  await ui.unmount()
})
