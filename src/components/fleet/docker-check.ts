import type { Device } from "@/lib/fleet/model";
import { isRunning } from "./format";

export function engineState(device: Device) {
  if (device.docker === "off") return "off";
  if (device.status === "offline") return "offline";
  if (!device.data) return "pending";
  return (
    device.data.dockerCheck ??
    (device.data.dockerError ? "unreachable" : "ready")
  );
}

export function engineInfo(device: Device) {
  const state = engineState(device);
  const items = device.data?.containers ?? [];
  const count = items.filter(isRunning).length;
  const [title, detail] = {
    ready: [
      count + " attivi su " + items.length,
      device.docker === "inventory"
        ? "Solo inventario e risorse."
        : device.docker === "manage"
          ? "Log e comandi abilitati."
          : "Inventario e log in sola lettura.",
    ],
    missing: [
      "Docker non rilevato",
      device.kind === "android"
        ? "Nessun motore Docker visibile in Termux. I processi Android sono in Servizi."
        : "Il controllo non ha trovato Docker. Le app avviate da Linux sono in Servizi.",
    ],
    "no-client": [
      "Client Docker assente",
      "È presente un componente di Docker, ma manca il comando per leggere i container.",
    ],
    denied: [
      "Accesso negato",
      "L’utente della dashboard non può leggere i container su questo dispositivo.",
    ],
    unreachable: [
      "Motore non raggiungibile",
      "Verifica che Docker sia avviato e che il client raggiunga il motore.",
    ],
    invalid: [
      "Risposta non valida",
      "Il controllo ha ricevuto dati incompleti. Verifica la versione del lettore.",
    ],
    restricted: [
      "Accesso limitato",
      "Il lettore SSH non ha autorizzato l’inventario da questo indirizzo.",
    ],
    off: [
      "Controllo disattivato",
      device.kind === "synology"
        ? "Il collegamento DSM legge i pacchetti del NAS."
        : "Il dispositivo non condivide l’inventario Docker.",
    ],
    offline: [
      "Dispositivo offline",
      "Il controllo riprenderà alla riconnessione.",
    ],
    pending: ["Verifica in corso", "Attendo la prima lettura del dispositivo."],
  }[state];
  return { state, title, detail };
}
