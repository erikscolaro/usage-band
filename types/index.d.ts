export type Limit = { kind: string; percentUsed: number; resetsAt?: string }
export type Usage = {
  tokens?: number
  window: number
  percent?: number
  limits: Limit[]
  /** Quando è arrivata l'ultima risposta del modello (ms di $.clock.now()). */
  lastAt: number | null
  /** L'ultima risposta ha letto dalla cache. */
  hit: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'usage-band': { usage: Usage | null; now: number; alerted: string }
  }
}
