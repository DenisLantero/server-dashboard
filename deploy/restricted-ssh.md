# Chiave SSH limitata per Linux

Il [profilo limitato](../scripts/restricted.py) consente letture delle risorse. Puoi abilitare l’inventario Docker e l’accesso alla dashboard di gioco locale. Il profilo esclude shell interattiva, accesso ai log Docker, gestione dei container e inoltro delle porte.

Gli indirizzi e l’utente di questa guida sono esempi. Sostituiscili con quelli della tua rete.

| Ruolo                            | Esempio        |
| -------------------------------- | -------------- |
| Macchina che ospita la dashboard | `192.168.1.20` |
| Server Linux da monitorare       | `192.168.1.40` |
| Utente sul server Linux          | `monitor`      |
| Alias SSH per la dashboard       | `games-reader` |

## 1. Crea la chiave sulla macchina della dashboard

Usa un file nuovo nella directory privata della dashboard. Se esiste già una chiave dedicata, verifica la sua origine prima di riutilizzarla.

```bash
data="$HOME/.local/share/server-dashboard"
install -d -m 700 "$data"
ssh-keygen -t ed25519 -N '' -f "$data/reader_ed25519" -C serverspace-reader
```

Il processo usa la chiave senza richiesta interattiva. Proteggi il file privato con permessi `600`. Trasferisci al server solo la chiave pubblica `reader_ed25519.pub`.

## 2. Installa il lettore sul server Linux

Esegui questi comandi come utente remoto da una copia dei sorgenti. Per i giochi usa l’utente che possiede la directory dati della dashboard esistente.

```bash
reader="$HOME/.local/lib/serverspace-reader"
install -d -m 700 "$reader"
install -m 600 scripts/probe.py scripts/games.py scripts/restricted.py "$reader/"
```

Crea `policy.json` in questa directory. Consenti solo le porte da verificare sul loopback. Il campo facoltativo `gamesPort` abilita lettura dei log, file e comandi di gioco già autorizzati.

```json
{
  "ports": [22, 9080],
  "gamesPort": 9080
}
```

Per il solo monitoraggio elimina `gamesPort` sia dalla policy sia da `hosts.json`. Imposta i permessi di `policy.json` a `600`. Il lettore conserva la sessione di gioco in `.session` sul server remoto.

Aggiungi una sola riga a `~/.ssh/authorized_keys`. Conserva le altre righe. Dopo le opzioni inserisci il contenuto della chiave pubblica.

```text
from="192.168.1.20",restrict,command="/usr/bin/python3 -IB /home/monitor/.local/lib/serverspace-reader/restricted.py" ssh-ed25519 PUBLIC_KEY serverspace-reader
```

Usa il percorso assoluto del lettore e l’IP sorgente visto dal server. [OpenSSH](https://man.openbsd.org/sshd.8#AUTHORIZED_KEYS_FILE_FORMAT) applica le restrizioni a questa chiave. Il comando forzato accetta soltanto `serverspace-sample` e `serverspace-games`.

## 3. Collega l’alias sulla macchina della dashboard

Aggiungi il blocco all’inizio di `$data/ssh_config`. Per gli altri dispositivi includi le definizioni SSH necessarie.

```sshconfig
Host games-reader
    HostName 192.168.1.40
    User monitor
    IdentityFile ~/.local/share/server-dashboard/reader_ed25519
    BatchMode yes
    StrictHostKeyChecking yes
    IdentitiesOnly yes
    ControlMaster no
    ControlPath none

Host *
    Include ~/.ssh/config
```

Confronta l’impronta della chiave host con quella mostrata dalla console del server prima di registrarla in `known_hosts`. Verifica gli alias con `ssh -F "$data/ssh_config" -G games-reader`.

Aggiungi la voce Linux di [hosts.example.json](../hosts.example.json) a `$data/hosts.json`. Allinea le porte a quelle di `policy.json`. Imposta `restricted` a `true`. Docker è disattivato per impostazione predefinita.

### Aggiornare il lettore per i consumi

Per aggiungere CPU e RAM alle unità systemd su un server già configurato, esegui questi comandi sul server Linux da una copia aggiornata dei sorgenti. La chiave SSH e la policy restano invariate.

```bash
reader="$HOME/.local/lib/serverspace-reader"
install -m 600 scripts/probe.py "$reader/probe.next" && mv "$reader/probe.next" "$reader/probe.py"
```

In **Servizi → Consumi** scegli il dispositivo. Le letture richiedono l’accesso a `cpu.stat` o `memory.current` del gruppo di ciascuna unità su cgroup v2.

### Inventario Docker facoltativo

1. Aggiorna insieme `probe.py` e `restricted.py` sul server Linux. Aggiungi `"dockerInventoryFrom": "192.168.1.20"` a `policy.json` usando lo stesso indirizzo sorgente di `from`.
2. Nella voce Linux di `hosts.json` sulla dashboard imposta `"docker": "inventory"`.
3. Esegui `serverspace-sample` come indicato sotto e controlla `dockerCheck`. Il valore `ready` conferma che il motore ha risposto. Con `off` verifica la policy e l’indirizzo sorgente. Con `missing` il lettore non ha rilevato Docker.

Il lettore confronta l’indirizzo con quello riportato da OpenSSH e usa solo un socket Unix locale. I privilegi dell’account restano invariati. Il profilo limitato rifiuta le modalità `read` e `manage`.

## 4. Verifica la riconnessione

```bash
ssh -F "$data/ssh_config" -T games-reader serverspace-sample |
  python3 -c 'import json, sys; print(json.load(sys.stdin)["os"])'
ssh -F "$data/ssh_config" -T games-reader true
```

Il primo comando deve mostrare il sistema operativo. Il secondo deve terminare con codice 64. Se esegue `true` con successo, ricontrolla la chiave e le restrizioni prima di procedere.

Dopo il riavvio del server, la raccolta riprende quando rete e SSH tornano disponibili. I giochi remoti richiedono anche l’avvio della loro dashboard HTTPS.

Per revocare l’accesso elimina solo la riga della chiave dedicata da `authorized_keys` e rimuovi il dispositivo dall’inventario. Se cambia la macchina della dashboard, configura una chiave distinta e un nuovo indirizzo sorgente.
