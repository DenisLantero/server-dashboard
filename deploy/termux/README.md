# Ospitare Serverspace su Android

Il telefono esegue Node.js, SQLite e Python direttamente in Termux. La [raccolta](../../src/lib/fleet/monitor.ts) aggiorna ogni dispositivo in autonomia.
Se i server remoti sono spenti, puoi accedere e consultare il telefono e lo storico.

Il [servizio](service.py) ascolta su `https://127.0.0.1:29080/`.
Per gli altri dispositivi serve un collegamento TCP dalla LAN a questa porta sul telefono.
Il collegamento deve conservare TLS e funzionare anche a computer spento. Configuralo sulla sola rete domestica.
La procedura seguente lascia invariati il router e il gateway.

## Requisiti

- Usa Linux per compilare con Node.js 22.13 o successivo, npm, Python 3, Java e D8.
- Prepara Termux con Python 3, OpenSSH, tar, util-linux e [Termux:Boot](https://github.com/termux/termux-boot). Apri Termux:Boot almeno una volta.
- Verifica la chiave host del telefono prima di registrare l’alias SSH `telefono` sul computer.
- Sostituisci l’alias e l’indirizzo di esempio `192.168.1.20` con i tuoi valori.

La verifica su Android 12 ARM64 ha usato Node.js 24, la piattaforma Android 31 e R8 8.5.35.
[DashboardKeys.java](DashboardKeys.java) usa il provider di Android 12 tramite `app_process`. Verifica il provider sulle altre versioni di Android.

## Prepara il pacchetto sul computer

Imposta `ANDROID_JAR` sul file `android.jar` della piattaforma Android e `R8_JAR` sul file JAR di R8.
Esegui questi comandi dalla radice del repository.

```bash
set -euo pipefail
umask 077
work=$(mktemp -d)
npm ci
npm run build
node deploy/termux/package.mjs "$work/app"
bash deploy/termux/build-keys.sh "$work/dashboard-keys.jar"
tar -C "$work/app" -czf "$work/app.tar.gz" .
sha256sum "$work/app.tar.gz"
```

[Il pacchetto](package.mjs) include il server HTTPS, le risorse compilate e le dipendenze JavaScript.
Il computer compila la configurazione TypeScript. Android usa il proprio eseguibile Node.js.

## Prima installazione

Sul computer verifica che la directory di destinazione sia nuova. Usa la stessa shell della compilazione.

```bash
ssh telefono 'set -eu; umask 077; cd "$HOME"; test ! -e server/serverspace; mkdir -p server/serverspace/local server/serverspace/releases/first'
tar -cf - -C deploy/termux runtime.sh service.py 40-serverspace -C "$work" dashboard-keys.jar |
  ssh telefono 'umask 077; cd ~/server/serverspace && tar -xf -'
ssh telefono 'cd ~/server/serverspace && chmod 400 dashboard-keys.jar && sh runtime.sh'
ssh telefono 'cd ~/server/serverspace && cat > app.tar.gz && sha256sum app.tar.gz' < "$work/app.tar.gz"
```

Confronta le impronte del pacchetto prima di estrarlo.
[runtime.sh](runtime.sh) scarica i pacchetti dai repository di Termux e li estrae nella cartella del servizio.
Il comando verifica Node.js, SQLite, Python e OpenSSL senza aggiornare gli altri servizi.

Sul telefono usa la directory `~/server/serverspace`.

```bash
set -eu
umask 077
cd ~/server/serverspace
tar -xzf app.tar.gz -C releases/first
ln -s releases/first current
printf '[]\n' > local/servers.json
printf '[{"id":"phone","name":"Telefono","kind":"android"}]\n' > local/hosts.json
```

Mantieni una sola voce locale senza `ssh`. Per altre macchine segui la [guida ai dispositivi](../../README.md#aggiungere-dispositivi).
Usa `local` come directory dei dati sul telefono. Limita la directory a `700` e i file a `600`.

### Aggiungi le sorgenti facoltative

- Per un server Linux configura la [chiave limitata](../restricted-ssh.md) con l’IP sorgente del telefono.
  Crea la nuova chiave in `local/reader_ed25519` sul telefono. Autorizza solo la chiave pubblica sul server.
  In `local/ssh_config` usa `IdentityFile ~/server/serverspace/local/reader_ed25519.pub` e `IdentitiesOnly yes`.
  Verifica la chiave host remota e mantieni `StrictHostKeyChecking yes`.
- Per un NAS con ID `nas` copia il certificato verificato in `local/nas.pem`.
  Prepara `nas.dsm.json` sul computer come indicato nella [guida DSM](../../README.md#nas-synology).

### Configura l’accesso

Sul computer, scegli la directory privata con la password casuale di `npm run setup`.
Conserva la password nel tuo gestore prima di spegnere il computer.
Se hai configurato il NAS, aggiungi il suo ID dopo `"$data"` nel comando seguente.

```bash
data="$HOME/.local/share/server-dashboard"
python3 deploy/termux/provision.py telefono 192.168.1.20 "$data"
```

[Il programma](provision.py) invia via SSH l’impronta della password casuale e gli accessi DSM selezionati.
Il telefono genera la chiave TLS e un certificato valido per 365 giorni.
Il servizio usa [Android Keystore](https://developer.android.com/privacy-and-security/keystore) per cifrare l’insieme dei dati riservati in `local/credentials.sealed`.
Il servizio verifica la decifratura prima di rimuovere la chiave SSH privata iniziale.

All’avvio, un agente SSH dedicato riceve la chiave in memoria.
[Il server](../../server.mjs) riceve i dati riservati su un canale privato con `DASHBOARD_SECRETS_STDIN=1`.
Limita l’accesso all’account Termux. Un processo con lo stesso UID può usare la chiave di Android Keystore.
La cancellazione dei dati di Termux può impedire il recupero del file cifrato.

## Avvia e verifica

Esegui sul telefono.

```bash
cd ~/server/serverspace
mkdir -p ~/.termux/boot
install -m 700 40-serverspace ~/.termux/boot/40-serverspace
touch enabled
~/.termux/boot/40-serverspace
```

Attendi l’avvio e verifica TLS sul telefono.

```bash
curl --cacert local/cert.pem -sS -o /dev/null -w '%{http_code}\n' https://127.0.0.1:29080/
curl --cacert local/cert.pem -sS -o /dev/null -w '%{http_code}\n' https://127.0.0.1:29080/api/fleet
```

La prima richiesta restituisce 200. La seconda restituisce 401 senza una sessione.
Dal computer leggi il certificato pubblico attraverso SSH e verifica l’impronta.

```bash
ssh telefono 'cat ~/server/serverspace/local/cert.pem' > "$work/phone.pem"
openssl x509 -in "$work/phone.pem" -noout -fingerprint -sha256 -enddate
curl --cacert "$work/phone.pem" -fsS -o /dev/null https://192.168.1.20:29080/
```

Apri l’indirizzo LAN nel browser e confronta l’impronta. Accedi e verifica due letture successive del telefono.
Verifica il riavvio del servizio prima di lasciare il telefono incustodito.
Il comportamento all’accensione dipende da Termux:Boot, dallo sblocco e dalle regole energetiche di Android.

## Certificato per Chrome su Android

Per installare la dashboard come app, Chrome deve riconoscere il certificato HTTPS. Se usi già un certificato attendibile per l’indirizzo scelto, passa alle [istruzioni di installazione](../../README.md#installa-lapp-sul-telefono).

Per una rete privata puoi creare una CA dedicata sul computer con Python e `cryptography` 42 o successivo. Usa il certificato pubblico verificato nel passaggio precedente. [Lo script](local-ca.py) firma la stessa chiave pubblica per l’IPv4 della LAN, `127.0.0.1` e `localhost`. La chiave privata del server resta sul telefono. La chiave di firma della CA esiste solo in memoria durante l’esecuzione.

Sul computer crea una nuova cartella di emissione e conserva le due impronte SHA-256 separatamente dal download.

```bash
python3 -IB deploy/termux/local-ca.py "$work/phone.pem" 192.168.1.20 "$work/issued"
openssl x509 -inform DER -in "$work/issued/serverspace-ca.crt" -out "$work/issued/serverspace-ca.pem"
openssl verify -purpose sslserver -verify_ip 192.168.1.20 -CAfile "$work/issued/serverspace-ca.pem" "$work/issued/cert.pem"
ssh telefono 'umask 077; cd ~/server/serverspace && mkdir incoming-ca'
tar -C "$work/issued" -cf - cert.pem serverspace-ca.crt serverspace-ca.pem |
  ssh telefono 'umask 077; cd ~/server/serverspace/incoming-ca && tar -xf -'
```

Sul telefono ferma il servizio come nella sezione [Aggiornamenti e ripristino](#aggiornamenti-e-ripristino). Conserva i certificati precedenti in una nuova directory privata prima di sostituirli.

```bash
cd ~/server/serverspace
backup=$(mktemp -d "$PWD/old-ca.XXXXXXXX")
for file in cert.pem serverspace-ca.crt serverspace-ca.pem; do
  if test -f "local/$file"; then cp -p "local/$file" "$backup/"; fi
done
mv incoming-ca/cert.pem incoming-ca/serverspace-ca.crt incoming-ca/serverspace-ca.pem local/
rmdir incoming-ca
touch enabled
~/.termux/boot/40-serverspace
```

Dopo l’avvio verifica dal computer che il file pubblico distribuito sia identico all’originale. Per le verifiche con `curl --cacert` sul telefono usa ora `local/serverspace-ca.pem`.

```bash
curl -fsS --cacert "$work/issued/serverspace-ca.pem" https://192.168.1.20:29080/serverspace-ca.crt |
  cmp - "$work/issued/serverspace-ca.crt"
```

1. Trasferisci solo `serverspace-ca.crt` sul dispositivo Android da cui consulterai la dashboard. Preferisci un canale già attendibile. Confronta l’impronta SHA-256 del file con quella della **CA** ricevuta separatamente.
2. Se scegli di fidarti di questa CA, cerca **Installa un certificato** nelle impostazioni di sicurezza di Android, scegli **Certificato CA** e seleziona il file verificato. La fiducia vale per le app che usano le CA dell’utente sul dispositivo. Rimuovi la singola CA dalle credenziali attendibili quando non serve più.
3. Riapri Chrome sulla rete domestica, verifica che l’indirizzo si apra senza avvisi e tocca **Installa app**. Usa la [procedura di Chrome](https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DAndroid&hl=it) se il pulsante apre la guida.

Il certificato del server dura 365 giorni. Prima della scadenza o dopo un cambio di indirizzo ripeti la procedura con una nuova CA e rimuovi quella precedente. Per ripristinare il certificato originale ferma il servizio, sposta i tre file appena installati fuori da `local`, ripristina la copia salvata e riavvia.

## Aggiornamenti e ripristino

Prepara ogni nuova versione in una cartella separata sotto `releases`. Mantieni `local` e il file cifrato sul telefono.
Prima del cambio annota la versione precedente e ferma il servizio.

```bash
cd ~/server/serverspace
readlink current
rm -f enabled
flock -w 30 service.lock true
```

Attendi che il blocco sia libero. Salva una copia coerente di SQLite prima della migrazione.
Punta `current` alla nuova cartella con `ln -sfn releases/NUOVA_VERSIONE current`.
Ripeti `touch enabled` e il comando di avvio. In caso di errore, ferma il servizio e ripristina il collegamento precedente.
Controlla `supervisor.log` e `service.log` sul telefono. Mantieni i log nella directory privata.
