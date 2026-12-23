# usage-band

Plugin per Claude Code:

- una riga sopra il prompt con il contesto usato rispetto al punto in cui parte il compact, lo stato della cache e i limiti del piano (finestra di 5 ore e settimanale);
  Linea sottile = il totale, linea spessa = il consumo, tacca sulla settimana = quanto tempo è già passato (se la linea spessa la supera, stai consumando più in fretta del tempo);
- un cerchio con i minuti di cache rimasti e il pulsante `♡` che la tiene viva (`♥` = attivo): poco prima della scadenza rilegge la cache con una richiesta da 1 token, che non compare in chat. Si ferma da solo dopo 8 rinnovi senza che tu scriva;
- il pulsante `⇲` che compatta la conversazione;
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
