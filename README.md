# Serverspace

Serverspace riunisce dispositivi Linux, Android e Synology in una dashboard HTTPS per la rete locale. Un processo Node.js raccoglie i dati e serve la stessa interfaccia su desktop e telefono.

| Sezione    | Cosa puoi fare                                                                                                               |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Panoramica | Confronta CPU, RAM, disco principale e tempo di attività. Apri un dispositivo per vedere temperature, volumi, dischi e rete. |
| Docker     | Verifica il motore di ogni dispositivo e cerca anche tra i container fermi. Leggi i log e gestisci i container autorizzati.  |
| Servizi    | Confronta CPU e RAM, verifica le app principali e cerca tra i servizi di sistema. Aggiungi ai preferiti quelli che segui.    |
| Giochi     | Controlla i server configurati, leggi il journal e modifica i file a gioco spento.                                           |
| Attività   | Apri gli avvisi attivi e consulta gli ultimi 200 eventi degli ultimi sette giorni.                                           |

## Avvio in rete locale

Usa Linux con Node.js 22.13 o successivo, npm, OpenSSL e Python 3. Serve anche il client OpenSSH per i dispositivi remoti. Esegui i comandi come utente della dashboard.

Sostituisci l’indirizzo di esempio con l’IPv4 locale della macchina che ospita Serverspace. Mantieni la stessa variabile durante configurazione e avvio.

```bash
export LISTEN_HOST=192.168.1.20
export DASHBOARD_DATA_DIR="$HOME/.local/share/server-dashboard"
npm ci
npm run setup
npm run build
npm start
```

1. Apri `https://192.168.1.20:9080/` con l’indirizzo scelto.
2. Verifica l’impronta del certificato locale prima di autorizzarlo nel browser.
3. Leggi la password dal file `password` nella directory dati.
4. Seleziona **Apri sul telefono** e inquadra il codice QR da un telefono sulla stessa rete.
5. Per installare l’app, segui la procedura per il tuo browser.

```bash
openssl x509 -in "$DASHBOARD_DATA_DIR/cert.pem" -noout -fingerprint -sha256
```

Il [codice QR](src/components/fleet/phone-access.tsx) contiene solo l’indirizzo.

[Setup](scripts/setup.mjs) crea la directory dati, la password, la coppia TLS e un `servers.json` vuoto. Conserva i file esistenti. Se cambi indirizzo, usa un certificato valido per il nuovo IP.

[Il server](server.mjs) usa `PORT=9080` e, senza `LISTEN_HOST`, ascolta su tutte le interfacce IPv4. Scegli una rete fidata e limita l’accesso alla LAN. Per lo sviluppo locale usa `LISTEN_HOST=127.0.0.1 npm run dev`.

### Durata dell’accesso

Seleziona **Resta connesso per 90 giorni** solo su un dispositivo personale. L’app Android e la PWA in modalità autonoma preselezionano questa opzione. Nel browser puoi attivarla al momento dell’accesso.

La [sessione](src/lib/login-sessions.ts) dura 90 giorni dal momento dell’accesso e sopravvive ai riavvii del server. Senza la spunta, il browser riceve un cookie di sessione. In questo caso il server accetta il cookie per un massimo di 12 ore. **Esci** revoca la sessione corrente. Per accedere da un dispositivo condiviso, togli la spunta e usa **Esci** al termine.

Il [gestore delle password](src/lib/password-manager.ts) può proporre il salvataggio dopo l’accesso. L’account si chiama **Serverspace**. Il modulo richiede solo la password. Su Android controlla le [impostazioni di compilazione automatica](deploy/android/README.md#salvare-la-password).

## Installa l’app sul telefono

Usa la versione di produzione su un indirizzo HTTPS riconosciuto dal telefono. Se Chrome mostra un avviso sul certificato, verifica prima la [CA della rete locale](deploy/termux/README.md#certificato-per-chrome-su-android). L’eccezione temporanea del browser può impedire l’installazione.

- **Android** — Apri la dashboard in [Chrome](https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DAndroid&hl=it). Tocca **Installa app** nella schermata di accesso o in Panoramica e conferma. Puoi anche aprire `/?install=1` sullo stesso indirizzo.
- **iPhone** — In [Safari](https://support.apple.com/it-it/guide/iphone/iphea86e5236/ios) scegli **Condividi → Aggiungi alla schermata Home**, attiva **Apri come app web** e conferma.

Se Chrome propone solo **Crea scorciatoia**, la dashboard si aprirà con la barra degli indirizzi. Su Android puoi scegliere **Scarica l’app Android** in `/?install=1` se il server distribuisce [l’APK firmato](deploy/android/README.md). Apri il file, conferma l’installazione e avvia Serverspace dall’elenco delle app. La password è la stessa della dashboard.

Il [service worker](public/sw.js) salva soltanto la pagina pubblica di riconnessione. Quando la dashboard è irraggiungibile, torna sulla rete di casa e tocca **Riprova**. Le letture, i log e i comandi richiedono il server.

## Aggiungere dispositivi

Senza `hosts.json` compare solo la macchina locale, con Docker disattivato. Per collegare altri dispositivi adatta [hosts.example.json](hosts.example.json) e salva la lista come `$DASHBOARD_DATA_DIR/hosts.json`. Mantieni soltanto le voci configurate.

- Assegna a ogni dispositivo un `id` stabile e un `name` leggibile. Lo storico usa l’ID.
- Usa `kind` uguale a `linux`, `android` o `synology`. La [validazione](src/lib/fleet/config.ts) accetta fino a 24 dispositivi.
- Per Linux e Android specifica l’alias `ssh`. Omettilo soltanto per la macchina locale. Il campo facoltativo `address` cambia l’etichetta mostrata.
- Per Synology specifica un IPv4 privato in `address`. La porta HTTPS predefinita è 5001.
- Configura fino a 16 verifiche TCP per dispositivo in `checks`. Ogni elemento richiede `name` e `port`.

Le verifiche Linux e Android usano il loopback del dispositivo. Per il NAS la dashboard controlla le porte dalla propria rete. Una porta aperta conferma la connessione TCP. Il servizio applicativo può comunque avere problemi.

### Linux e Android via SSH

Configura una chiave e verifica l’identità SSH di ogni macchina prima di collegarla. Serverspace usa `$DASHBOARD_DATA_DIR/ssh_config` se presente, altrimenti usa la configurazione OpenSSH ordinaria. Il [client](src/lib/fleet/process.ts) rifiuta chiavi host sconosciute o cambiate.

Con un alias ordinario, la dashboard invia [probe.py](scripts/probe.py) a Python 3 tramite standard input. L’account SSH mantiene i permessi della propria shell. Per una chiave dedicata su Linux usa il [profilo limitato](deploy/restricted-ssh.md).

Su Android avvia SSH in Termux e rendi disponibile `python3`. **CPU Termux** indica la quota dei processi visibili a Termux sul totale dei core. Android può nascondere contatori di rete, sensori e processi di altre applicazioni.

Attiva `gateway: true` soltanto se esiste `~/.config/tenda-usb/status.json`. Il lettore usa `time`, `active`, `verified`, `wired_apps` e `nas_recent`. Dopo 20 secondi i valori risultano sconosciuti.

### NAS Synology

Il [lettore DSM](src/lib/fleet/synology.ts) controlla HTTPS e le altre porte anche senza un account. Per leggere le risorse con `id: "nas"` prepara nella directory dati due file privati.

1. Salva il certificato del server in `nas.pem`. Confronta l’impronta SHA-256 con una copia verificata dall’amministrazione DSM.
2. Crea `nas.dsm.json` con i campi JSON `account` e `password`. Usa un account con i soli permessi necessari.
3. Imposta `chmod 600 "$DASHBOARD_DATA_DIR/nas.dsm.json"`.

Sostituisci `nas` con l’ID configurato. La dashboard verifica il certificato prima di inviare la richiesta HTTPS. Se cambia, controlla il nuovo certificato prima di aggiornare il file. Un accesso rifiutato sospende i tentativi fino alla modifica dei dati o al riavvio.

DSM può limitare i dati disponibili per account e versione. Inventario dischi e pacchetti si aggiornano ogni tre minuti circa. La dashboard usa solo letture e autenticazione DSM.

## Letture e storico

Il [monitor](src/lib/fleet/monitor.ts) avvia un ciclo ogni 30 secondi. Una scheda visibile chiede aggiornamenti ogni 10 secondi. Più schede condividono la raccolta. I dispositivi lenti rispondono in autonomia. Il NAS mantiene almeno 25 secondi tra una lettura completata e il tentativo successivo.

**Pausa** ferma gli aggiornamenti delle metriche nella scheda. La raccolta sul server continua. Imposta `DASHBOARD_COLLECT=0` per raccogliere solo durante le richieste.

- Su Linux la CPU usa la variazione dei contatori di tutti i core. La RAM occupata usa `MemTotal - MemAvailable`.
- Il disco principale è il primo volume della scheda dispositivo. I valori mancanti mostrano **N/D**.
- Lo [storico SQLite](src/lib/fleet/history.ts) conserva sette giorni in `monitor.sqlite`. La pulizia avviene circa ogni ora.
- Nel grafico scegli una risorsa e un intervallo da 15 minuti a sette giorni. Tocca un punto oppure usa le frecce.
- La legenda nasconde singole serie. Il CSV esporta le serie visibili e le medie degli intervalli mostrati. Le interruzioni lasciano spazi vuoti.
- Gli [avvisi](src/lib/fleet/health.ts) segnalano CPU, RAM o spazio occupato dal 90%, errori dei servizi e problemi di Docker o dei dischi.

## Servizi

**Principali** raggruppa per dispositivo le applicazioni attive, le verifiche di rete e tutte le voci in errore. Le [descrizioni](src/components/fleet/service-info.ts) spiegano a cosa servono le app riconosciute. Una porta raggiungibile conferma soltanto la connessione TCP.

Tocca la stella per ritrovare una voce in **Preferiti** sullo stesso browser. **Tutti** mostra anche i nomi tecnici e i processi di sistema. La ricerca esplora l’intero elenco e permette di filtrare per dispositivo, origine e stato.

Apri un dispositivo per vedere le cinque voci che usano più RAM. Tocca **CPU** o **RAM** per cambiare l’ordine. **Vedi tutti** mantiene il dispositivo e l’ordine scelti. In **Servizi → Consumi** puoi cercare un nome e confrontare più dispositivi.

La CPU è una percentuale della capacità del dispositivo. La RAM dipende dalla fonte.

- **Linux** usa i [cgroup v2](https://docs.kernel.org/admin-guide/cgroup-v2.html) di systemd. La memoria di un’unità comprende i processi figli e la cache. Se usi una chiave SSH limitata, [aggiorna il lettore](deploy/restricted-ssh.md#aggiornare-il-lettore-per-i-consumi).
- **Android** raggruppa per nome i processi visibili a Termux. La [memoria residente](https://man7.org/linux/man-pages/man5/proc_pid_stat.5.html) può contare la stessa pagina condivisa più volte.
- **Synology** mostra i [processi DSM](https://kb.synology.com/en-us/DSM/help/DSM/ResourceMonitor/rsrcmonitor_processes?version=7) raggruppati per nome con la loro memoria privata. Un pacchetto può usare più processi. La dashboard richiede l’elenco solo nelle pagine del NAS e dei servizi e lo riusa per 30 secondi.

La tabella mostra le letture correnti. Lo storico conserva le metriche del dispositivo. Un servizio attivo compare in **Consumi** quando ha almeno una misura. **N/D** indica una lettura mancante. I controlli delle porte verificano la raggiungibilità.

## Docker

Scegli la [modalità](src/lib/fleet/docker.ts) per dispositivo in `hosts.json`. Il [lettore](scripts/probe.py) richiede la CLI Docker sul dispositivo e l’accesso al motore.

| `docker`    | Permessi nell’interfaccia                                                                               |
| ----------- | ------------------------------------------------------------------------------------------------------- |
| `off`       | Nessuna lettura o azione. È il valore predefinito.                                                      |
| `inventory` | Elenco dei container attivi e fermi e statistiche sul socket locale. Esclude log e comandi di gestione. |
| `read`      | Inventario, statistiche e ultime 200 righe di log.                                                      |
| `manage`    | Lettura, avvio, arresto, riavvio, sospensione e ripresa.                                                |

Con `inventory` la dashboard ripete il controllo a ogni raccolta. Mostra zero container solo quando il motore risponde con un elenco vuoto. Se mancano il motore, il client o i permessi, la scheda del dispositivo spiega il problema. Su Android la verifica copre l’ambiente Termux. Un motore in una macchina virtuale separata richiede una sorgente dedicata.

Per `read` e `manage` verifica il contesto attivo con `docker context show` come utente della dashboard. Ogni azione richiede conferma. Il server ricontrolla ID completo e stato del container prima del comando. Poi verifica l’esito con una nuova lettura. Il valore CPU Docker può superare il 100% su più core.

Le modalità regolano le operazioni della dashboard. L’account del processo conserva i propri privilegi Docker. Su Linux il gruppo `docker` può conferire [privilegi di root](https://docs.docker.com/engine/install/linux-postinstall/). I log possono contenere dati sensibili. Limita l’accesso alla dashboard.

## Server di gioco

Le installazioni esistenti mantengono `servers.json` e la directory dati. Per aggiungere giochi locali adatta [servers.example.json](servers.example.json). Specifica unità systemd, `scope` uguale a `user` o `system` e percorsi assoluti. Il backend usa i permessi dell’utente che esegue il processo.

Per una dashboard già attiva su un server SSH imposta `gamesPort` sulla sua porta HTTPS. Il [collegamento](scripts/games.py) usa `127.0.0.1` sul server remoto. Richiede il certificato valido per quel loopback e i file in `~/.local/share/server-dashboard`. Password e backup restano sul server di gioco.

- Apri **Giochi** per vedere lo stato delle unità. Arresto e riavvio richiedono conferma. Il riavvio conferma la ricezione del comando.
- In **Log** consulta gli ultimi 200 eventi del journal accessibili all’utente. Il pannello aggiorna i log ogni quattro secondi. Puoi sospendere la lettura.
- In **Configurazione** modifica l’avvio al boot senza cambiare lo stato corrente. Le dipendenze systemd possono comunque avviare un’unità disabilitata.
- Apri i file UTF-8 fino a 200 KB. Salva con l’unità inattiva o fallita. Il [backend](src/lib/control.ts) controlla la revisione e crea un backup prima della sostituzione atomica.
- Per ripristinare un file ferma il gioco e copia il backup scelto da `backups/<id>/`. Controlla la sintassi prima di riavviare. Gestisci manualmente la conservazione dei backup.

## Esecuzione continua e cambio di macchina

Usa un solo processo Node.js. I campioni in corso e le code dei comandi risiedono in memoria. Tieni chiavi, configurazioni reali, certificati, backup e storico fuori dal repository.

Il server conserva in `sessions.sqlite` la scadenza e un codice di verifica per ogni sessione. Mantieni i permessi del file a `600` ed escludilo dai backup. Per revocare tutte le sessioni arresta la dashboard, elimina `sessions.sqlite` dalla directory dati e riavvia la dashboard. Lo storico resta in `monitor.sqlite`.

Per partire al boot su Linux adatta [l’unità utente](deploy/server-dashboard.service.example). Imposta directory, percorso assoluto di Node.js e indirizzo di ascolto. Installa il file come `~/.config/systemd/user/server-dashboard.service`.

```bash
systemctl --user daemon-reload
systemctl --user enable --now server-dashboard.service
```

Per avviare i servizi utente prima del login, un amministratore può abilitare il linger con `loginctl enable-linger "$USER"`.

Per ospitare Serverspace su **Android**, segui la [guida per Termux](deploy/termux/README.md).
Il telefono gestisce HTTPS, accesso, letture e storico anche con i dispositivi remoti spenti.
Per aprire la dashboard da altri dispositivi serve un collegamento HTTPS dalla LAN al server locale del telefono.

Per trasferire lo storico, arresta il vecchio processo e crea un backup coerente di SQLite.
Usa gli stessi ID per conservare i grafici. Conserva una copia del database prima di cambiare versione.

## Verifica delle modifiche

Dopo `npm ci` esegui le stesse verifiche della [CI](.github/workflows/ci.yml).

```bash
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
npx playwright install --with-deps chromium webkit
PLAYWRIGHT_WEBKIT=1 npm run test:ui
```

Playwright usa API simulate su `127.0.0.1:3100`. Senza `PLAYWRIGHT_WEBKIT=1` copre Chromium su desktop e telefono. L’opzione aggiunge WebKit con profilo iPhone.

`npm run test:integration` richiede una sessione systemd utente. Crea e rimuove un servizio temporaneo, controlla il journal e verifica i backup.

`npm run test:docker` richiede Docker e l’immagine locale `alpine:3.23`. Il [test](tests/live/docker.test.ts) crea un container temporaneo senza rete e lo rimuove alla fine.

Il [contesto di prodotto](PRODUCT.md) e le [regole visive](DESIGN.md) descrivono i criteri per l’interfaccia.
