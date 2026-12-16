import type { Device, Service } from "@/lib/fleet/model";
import { isActive, isCheck, serviceScope } from "./format";

type Guide = [title: string, purpose: string, featured?: boolean];
const guides = new Map<string, Guide>([
  [
    "ssh",
    ["Accesso SSH", "Permette di amministrare il dispositivo da remoto.", true],
  ],
  ["sshd", ["Accesso SSH", "Accetta le connessioni remote autorizzate.", true]],
  [
    "ssh-agent",
    [
      "Chiavi SSH",
      "Conserva in memoria le chiavi per le connessioni autorizzate.",
    ],
  ],
  ["smbd", ["File condivisi", "Condivide cartelle in rete con Samba.", true]],
  [
    "smb",
    [
      "File condivisi",
      "Consente di aprire le cartelle di rete tramite SMB.",
      true,
    ],
  ],
  [
    "smb service",
    ["Condivisione SMB", "Gestisce le cartelle condivise del NAS.", true],
  ],
  [
    "dsm",
    ["Pannello del NAS", "Apre la gestione di dischi, utenti e backup.", true],
  ],
  [
    "t3 code",
    ["T3 Code", "Consente di accedere ai progetti sul dispositivo.", true],
  ],
  [
    "server-dashboard",
    ["Serverspace", "Gestisce il pannello dei server di gioco.", true],
  ],
  [
    "serverspace",
    ["Serverspace", "Mostra i dispositivi della rete e le loro risorse.", true],
  ],
  [
    "terraria",
    ["Terraria", "Ospita il mondo di gioco per i giocatori connessi.", true],
  ],
  [
    "minecraft",
    [
      "Minecraft",
      "Ospita il mondo di gioco e le sessioni dei giocatori.",
      true,
    ],
  ],
  [
    "palworld",
    ["Palworld", "Ospita il mondo di gioco e le sessioni dei giocatori.", true],
  ],
  [
    "palworld-backup",
    ["Backup di Palworld", "Copia i salvataggi e la configurazione del gioco."],
  ],
  ["docker", ["Docker", "Avvia e gestisce i container.", true]],
  [
    "containerd",
    [
      "Esecuzione dei container",
      "Gestisce le immagini e i processi dei container.",
    ],
  ],
  [
    "nginx",
    ["Nginx", "Serve siti web e inoltra richieste alle applicazioni.", true],
  ],
  ["apache2", ["Apache", "Risponde alle richieste dei siti web.", true]],
  ["caddy", ["Caddy", "Serve siti e gestisce i certificati HTTPS.", true]],
  [
    "jellyfin",
    ["Jellyfin", "Riproduce film, serie e musica sulla rete.", true],
  ],
  [
    "plexmediaserver",
    ["Plex", "Condivide la libreria multimediale in rete.", true],
  ],
  [
    "cloudflared",
    [
      "Tunnel Cloudflare",
      "Collega un servizio locale alla rete Cloudflare.",
      true,
    ],
  ],
  [
    "gateway usb",
    ["Gateway USB", "Collega il telefono alla rete via Ethernet.", true],
  ],
  [
    "tunnel vpn",
    [
      "Tunnel VPN",
      "Indica se il gateway ha verificato la connessione VPN.",
      true,
    ],
  ],
  [
    "wired termux",
    [
      "Rete di Termux",
      "Dà ai programmi del telefono accesso alla rete cablata.",
      true,
    ],
  ],
  [
    "heartbeat nas",
    [
      "Collegamento al NAS",
      "Controlla se il NAS di riserva ha risposto di recente.",
      true,
    ],
  ],
  ["wired-apps", ["Rete delle app", "Collega Termux alla rete cablata."]],
  [
    "wired-ssh",
    ["SSH via cavo", "Inoltra l’accesso SSH autorizzato al telefono."],
  ],
  [
    "fast-worker",
    ["Traffico del gateway", "Gestisce i pacchetti di rete del gateway USB."],
  ],
  [
    "proot",
    ["Ambiente Linux", "Esegue programmi Linux nello spazio di Termux."],
  ],
  [
    "qemu-system-aar",
    ["Macchina virtuale", "Esegue un sistema operativo ospite sul telefono."],
  ],
  ["t3", ["T3 Code", "Gestisce le sessioni di sviluppo."]],
  ["postgres", ["PostgreSQL", "Gestisce i database delle applicazioni."]],
  ["synoscgi", ["API di DSM", "Risponde alle richieste di gestione del NAS."]],
  ["python3", ["Python 3", "Esegue gli script e i programmi Python."]],
  [
    "file station",
    ["File Station", "Permette di sfogliare i file del NAS dal browser.", true],
  ],
  [
    "cloud sync",
    [
      "Cloud Sync",
      "Sincronizza le cartelle del NAS con lo spazio cloud.",
      true,
    ],
  ],
  [
    "antivirus essential",
    ["Antivirus", "Controlla i file del NAS alla ricerca di malware.", true],
  ],
  [
    "active insight",
    ["Active Insight", "Monitora lo stato e le prestazioni del NAS."],
  ],
  [
    "secure signin service",
    ["Accesso al NAS", "Gestisce la verifica dell’identità durante l’accesso."],
  ],
  [
    "universal search",
    ["Ricerca sul NAS", "Indicizza nomi e contenuti dei file."],
  ],
  [
    "san manager",
    [
      "Archiviazione di rete",
      "Gestisce i dischi virtuali condivisi con altri sistemi.",
    ],
  ],
  [
    "oauth service",
    [
      "Autorizzazioni delle app",
      "Gestisce l’accesso delle applicazioni ai servizi del NAS.",
    ],
  ],
  [
    "surveillance video extension",
    [
      "Video di sorveglianza",
      "Aggiunge il supporto ai formati video delle telecamere.",
    ],
  ],
  [
    "python2",
    ["Python 2", "Esegue gli script usati da alcuni pacchetti del NAS."],
  ],
  ["drive", ["Drive", "Gestisce i file sincronizzati con il NAS.", true]],
  ["ufw", ["Firewall", "Applica le regole sul traffico di rete."]],
  [
    "unattended-upgrades",
    [
      "Aggiornamenti automatici",
      "Installa gli aggiornamenti di sistema previsti.",
    ],
  ],
  [
    "networkmanager",
    [
      "Gestione della rete",
      "Configura le connessioni di rete del dispositivo.",
    ],
  ],
  [
    "systemd-resolved",
    ["Risoluzione dei nomi", "Traduce i nomi di rete in indirizzi IP."],
  ],
  [
    "systemd-journald",
    ["Registro di sistema", "Raccoglie i messaggi e gli errori dei programmi."],
  ],
  [
    "apparmor",
    ["Protezione delle app", "Limita le risorse che ogni programma può usare."],
  ],
  [
    "cron",
    ["Operazioni programmate", "Avvia attività agli orari configurati."],
  ],
  ["chrony", ["Orologio di sistema", "Sincronizza l’ora tramite la rete."]],
  [
    "dbus",
    ["Messaggi di sistema", "Permette ai programmi di comunicare fra loro."],
  ],
  [
    "snapd",
    [
      "Pacchetti Snap",
      "Gestisce l’installazione e gli aggiornamenti delle app Snap.",
    ],
  ],
  [
    "thermald",
    ["Controllo termico", "Regola le prestazioni per limitare il calore."],
  ],
  [
    "udisks2",
    ["Dischi e volumi", "Rileva e gestisce i dispositivi di archiviazione."],
  ],
  [
    "rsyslog",
    ["Registro degli eventi", "Scrive e inoltra i messaggi di sistema."],
  ],
  [
    "polkit",
    ["Autorizzazioni", "Controlla chi può eseguire operazioni amministrative."],
  ],
]);

const aliases = new Map([
  ["ssh", "ssh"],
  ["sshd", "ssh"],
  ["server-dashboard", "serverspace"],
  ["smb service", "smb"],
  ["smbd", "smb"],
]);

export function serviceInfo(device: Device, item: Service) {
  const key = item.name.toLowerCase().replace(/\.service$/, "");
  const check = isCheck(item);
  const known = guides.get(key);
  const gamePanel =
    item.scope === "tcp" &&
    key === "serverspace" &&
    device.games &&
    !device.local;
  const title = gamePanel ? "Pannello dei giochi" : (known?.[0] ?? item.name);
  let purpose = gamePanel
    ? "Collega i server di gioco a Serverspace."
    : known?.[1];
  if (!purpose) {
    if (item.scope === "tcp")
      purpose = "Controlla se la porta risponde alle connessioni.";
    else if (item.scope === "dsm") purpose = "Applicazione installata sul NAS.";
    else if (item.scope === "dsm-process")
      purpose = "Processo del NAS rilevato da DSM.";
    else if (item.scope === "termux")
      purpose = "Processo in esecuzione nell’ambiente Linux del telefono.";
    else if (key.startsWith("systemd-fsck"))
      purpose = "Controlla l’integrità di un disco durante l’avvio.";
    else if (key.startsWith("systemd-"))
      purpose = "Componente interno che Linux usa per gestire il sistema.";
    else
      purpose =
        item.description ||
        (item.scope === "user"
          ? "Servizio dell’utente."
          : "Servizio di sistema.");
  }
  const alsoChecked = aliases.get(key);
  const duplicate =
    !check &&
    alsoChecked &&
    device.data?.services.some(
      (s) => s.scope === "tcp" && s.name.toLowerCase() === alsoChecked,
    );
  const application =
    known?.[2] ??
    ((item.scope === "dsm" && !known) ||
      (item.scope === "user" && item.state === "running" && !known));
  const featured =
    item.state === "failed" ||
    check ||
    Boolean(
      application &&
      item.scope !== "dsm-process" &&
      isActive(item) &&
      !duplicate,
    );
  const label = serviceScope[item.scope];
  const technical = [
    item.name !== title ? item.name : "",
    item.description !== purpose ? item.description : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return { title, purpose, technical, featured, label };
}

export function serviceKey(device: Device, item: Service) {
  return JSON.stringify([
    device.id,
    item.scope,
    item.name,
    item.scope === "tcp" ? item.description : "",
  ]);
}
