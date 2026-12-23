export type Limit = { kind: string; percentUsed: number; resetsAt?: string }
export type Usage = {
  tokens?: number
  window: number
  /** Token a cui parte il compact automatico (o la finestra, se è spento). */
  compactAt?: number
  limits: Limit[]
  /** Quando scade la cache del prompt (ms di $.clock.now()); assente se non c'è cache. */
  cacheExpiresAt?: number
  ttl?: '5m' | '1h'
  /** Fin dove l'ha portata l'ultimo rinnovo di «Tieni viva». */
  renewedUntil?: number
}

declare module 'claude-code' {
  interface PluginState {
    'usage-band': { usage: Usage | null; now: number; alerted: string; keep: { isOn: boolean; count: number } }
  }
}
