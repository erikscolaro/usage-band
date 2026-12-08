# usage-band

Plugin per Claude Code:

- una riga sopra il prompt con il contesto usato, lo stato della cache e i limiti del piano (finestra di 5 ore e settimanale);
- un avviso quando la finestra di 5 ore arriva al 95%: notifica di sistema e un messaggio a Claude nella sessione;
- il tool `rate_limits`, che Claude può chiamare per leggere gli stessi dati (contesto, 5 ore, settimanale, orari di azzeramento).

## Installazione

Al prompt di Claude Code, in un terminale:

```
/plugin install usage-band --marketplace erikscolaro/usage-band
```

Rispondi `y` per aggiungere il marketplace, poi scegli lo scope utente.

Da shell:

```
claude plugin install usage-band --marketplace erikscolaro/usage-band
```

Per aggiornarlo: `claude plugin update usage-band@usage-band`.
