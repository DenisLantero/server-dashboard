"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { Download, EllipsisVertical, Share, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { androidClient } from "./android";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type InstallPrompt = Event & {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};
type Installation = {
  installed: boolean;
  available: boolean;
  start: () => void;
};
const InstallContext = createContext<Installation | null>(null);

function AndroidPackage() {
  const [checksum, setChecksum] = useState("");
  useEffect(() => {
    const cancel = new AbortController();
    void fetch("/serverspace.apk", {
      method: "HEAD",
      credentials: "omit",
      cache: "no-store",
      signal: cancel.signal,
    })
      .then((response) => {
        const digest = response.headers.get("X-APK-SHA256");
        if (response.ok && digest && /^[a-f0-9]{64}$/.test(digest))
          setChecksum(digest);
      })
      .catch(() => {
        // Most installations only host the PWA.
      });
    return () => cancel.abort();
  }, []);
  if (!checksum) return null;
  return (
    <section className="android-download" aria-label="App Android">
      <Button asChild size="lg">
        <a href="/serverspace.apk" download="serverspace.apk">
          <Download /> Scarica l’app Android
        </a>
      </Button>
      <p>
        Se Chrome offre solo una scorciatoia, apri il file APK e installa
        Serverspace. L’app si apre senza barra degli indirizzi.
      </p>
      <details>
        <summary>Verifica il file APK</summary>
        <p>Confronta l’impronta SHA-256 con quella ricevuta separatamente.</p>
        <code>{checksum}</code>
      </details>
    </section>
  );
}

function LocalTrust() {
  const [fingerprint, setFingerprint] = useState("");
  useEffect(() => {
    const cancel = new AbortController();
    void fetch("/serverspace-ca.crt", {
      method: "HEAD",
      credentials: "omit",
      cache: "no-store",
      signal: cancel.signal,
    })
      .then((res) => {
        const digest = res.headers.get("X-Certificate-SHA256");
        if (
          res.ok &&
          digest &&
          /^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(digest)
        )
          setFingerprint(digest);
      })
      .catch(() => {
        /* A local CA is optional. */
      });
    return () => cancel.abort();
  }, []);
  if (!fingerprint) return null;
  return (
    <>
      <p>
        Prima di installare il certificato CA, controlla l’impronta SHA-256 del
        file con la copia ricevuta separatamente.
      </p>
      <code>{fingerprint}</code>
      <Button asChild variant="outline">
        <a href="/serverspace-ca.crt" download="serverspace-ca.crt">
          <Download />
          Scarica certificato CA
        </a>
      </Button>
      <p>
        In Impostazioni cerca <strong>Installa un certificato</strong> e scegli{" "}
        <strong>Certificato CA</strong>. Seleziona il file verificato e riapri
        Chrome.
      </p>
    </>
  );
}

export function InstallProvider({ children }: { children: React.ReactNode }) {
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [installed, setInstalled] = useState(true);
  const [platform, setPlatform] = useState<"android" | "ios" | "desktop">(
    "desktop",
  );
  const [blocked, setBlocked] = useState(false);
  const [help, setHelp] = useState(false);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (androidClient()) return;
    const standalone = window.matchMedia("(display-mode: standalone)");
    const ios =
      /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const inApp = () =>
      standalone.matches ||
      !!(navigator as Navigator & { standalone?: boolean }).standalone;
    const init = () => {
      setPlatform(
        ios
          ? "ios"
          : /Android/.test(navigator.userAgent)
            ? "android"
            : "desktop",
      );
      setInstalled(inApp());
      setBlocked(!window.isSecureContext);
      setHelp(
        !inApp() && new URLSearchParams(location.search).get("install") === "1",
      );
    };
    init();
    function capture(e: Event) {
      e.preventDefault();
      setPrompt(e as InstallPrompt);
    }
    function complete() {
      setPrompt(null);
      setInstalled(true);
      setHelp(false);
    }
    function changed() {
      if (inApp()) complete();
    }
    window.addEventListener("beforeinstallprompt", capture);
    window.addEventListener("appinstalled", complete);
    standalone.addEventListener("change", changed);
    if (process.env.NODE_ENV === "production") {
      if (window.isSecureContext && "serviceWorker" in navigator) {
        void navigator.serviceWorker
          .register("/sw.js", { scope: "/", updateViaCache: "none" })
          .catch(() => setBlocked(true));
      }
    }
    return () => {
      window.removeEventListener("beforeinstallprompt", capture);
      window.removeEventListener("appinstalled", complete);
      standalone.removeEventListener("change", changed);
    };
  }, []);
  async function start() {
    if (pending) return;
    if (!prompt) {
      setHelp(true);
      return;
    }
    setPending(true);
    setPrompt(null);
    try {
      await prompt.prompt();
      setHelp(false);
      if ((await prompt.userChoice).outcome === "accepted") setInstalled(true);
    } catch {
      setHelp(true);
    } finally {
      setPending(false);
    }
  }
  return (
    <InstallContext.Provider value={{ installed, available: !pending, start }}>
      {children}
      <Dialog open={help && !installed} onOpenChange={setHelp}>
        <DialogContent className="phone-access install-help">
          <DialogHeader>
            <DialogTitle>Installa Serverspace</DialogTitle>
            <DialogDescription>
              Apri la dashboard dalla schermata Home quando sei sulla rete di
              casa.
            </DialogDescription>
          </DialogHeader>
          {platform === "android" && !blocked && <AndroidPackage />}
          {prompt ? (
            <Button
              onClick={start}
              variant={platform === "android" ? "outline" : "default"}
            >
              <Download />
              Installa app web
            </Button>
          ) : platform === "ios" ? (
            <ol>
              <li>
                In Safari apri <Share aria-hidden="true" />{" "}
                <strong>Condividi</strong>.
              </li>
              <li>
                Scegli <strong>Aggiungi alla schermata Home</strong>.
              </li>
              <li>
                Attiva <strong>Apri come app web</strong> e tocca{" "}
                <strong>Aggiungi</strong>.
              </li>
            </ol>
          ) : platform === "android" ? (
            <div className="chrome-install">
              <strong>Da Chrome</strong>
              <ol>
                <li>
                  Nel menu <EllipsisVertical aria-hidden="true" /> tocca{" "}
                  <strong>Installa e crea scorciatoia</strong> o{" "}
                  <strong>Aggiungi a schermata Home</strong>.
                </li>
                <li>
                  Scegli <strong>Installa</strong> se disponibile. Una
                  scorciatoia mantiene la barra di Chrome.
                </li>
              </ol>
            </div>
          ) : (
            <p>
              In Chrome o Edge usa l’icona di installazione nella barra degli
              indirizzi. Su Mac, in Safari scegli File e poi Aggiungi al Dock.
            </p>
          )}
          {blocked && !prompt && (
            <div className="install-warning" role="status">
              <strong>Verifica la connessione HTTPS</strong>
              <p>
                Se il browser segnala un certificato non attendibile,
                l’installazione completa può essere bloccata. Una scorciatoia
                apre solo il browser.
              </p>
              {platform === "android" && <LocalTrust />}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </InstallContext.Provider>
  );
}

export function InstallApp() {
  const state = useContext(InstallContext);
  if (!state || state.installed) return null;
  return (
    <Button
      type="button"
      className="install-app"
      variant="outline"
      onClick={state.start}
      disabled={!state.available}
    >
      <Smartphone data-icon="inline-start" /> Installa app
    </Button>
  );
}
