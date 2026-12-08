---
name: usage-band
description: Uso del piano Claude (finestra di 5 ore, settimanale e contesto della conversazione). Usala quando l'utente chiede quanto ha usato, la percentuale dei limiti, quando si azzerano, o chiede di installare la barra usage-band su questo PC.
---

# usage-band

Questa cartella è insieme una skill e un plugin di Claude Code. Il plugin disegna una riga sopra il prompt (contesto usato, cache, limite 5 ore e settimanale) e registra il tool `mcp__usage-band__rate_limits`.

## Leggere l'uso

1. Se il tool `mcp__usage-band__rate_limits` è disponibile (anche via ToolSearch), chiamalo. Risponde con un JSON: `context` (token usati, finestra, `percentUsed` del contesto di questa conversazione) e `limits`: per `five_hour` e `seven_day` la percentuale usata (`percentUsed`) e quando si azzera (`resetsAt`, UTC).
2. Riporta in breve: percentuale e orario di azzeramento in ora locale.

## Installare su questo PC

Se il tool non c'è, il plugin non è installato su questo PC (succede quando la skill arriva sincronizzata da claude.ai):

1. Esegui `claude plugin install usage-band --marketplace erikscolaro/usage-band` (rispondi `y` al marketplace, scope utente).
2. Di' all'utente di eseguire `/reload-plugins` (o di riavviare Claude Code). Da quel momento la riga sopra il prompt e il tool sono attivi.

Non copiare anche la cartella in `~/.claude/skills/`: il plugin si caricherebbe due volte.
