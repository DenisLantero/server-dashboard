"use client";

import { useState } from "react";
import { QrCode, Copy, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from "@/components/ui/dialog";

export function PhoneAccess() {
  const [url, setUrl] = useState("");
  const [src, setSrc] = useState("");
  const [message, setMessage] = useState("");
  const [copied, setCopied] = useState(false);
  async function show() {
    setMessage("");
    setCopied(false);
    const origin = window.location.origin;
    const host = window.location.hostname;
    if (["localhost", "127.0.0.1", "0.0.0.0", "[::1]"].includes(host)) {
      setMessage(
        "Apri la dashboard con l’indirizzo della rete locale per generare il codice.",
      );
      return;
    }
    setUrl(origin);
    try {
      const qr = await import("qrcode");
      setSrc(
        await qr.toDataURL(origin + "/", {
          errorCorrectionLevel: "M",
          width: 240,
          margin: 4,
          color: { dark: "#17151f", light: "#fcfbff" },
        }),
      );
    } catch {
      setMessage("Copia l’indirizzo e aprilo sul telefono.");
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setMessage("Seleziona l’indirizzo per copiarlo.");
    }
  }
  return (
    <Dialog
      onOpenChange={(open) => {
        if (open) void show();
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          aria-label="Apri sul telefono"
          title="Apri sul telefono"
        >
          <QrCode data-icon="inline-start" />
          <span>Apri sul telefono</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="phone-access">
        <DialogHeader>
          <DialogTitle>Apri sul telefono</DialogTitle>
          <DialogDescription>
            Collega il telefono alla stessa rete Wi-Fi e inquadra il codice.
            Accedi con la password della dashboard.
          </DialogDescription>
        </DialogHeader>
        {src && (
          <div
            role="img"
            aria-label="Codice QR dell’indirizzo locale"
            className="phone-qr"
            style={{ backgroundImage: "url(" + src + ")" }}
          />
        )}
        {url && (
          <div className="copy-link">
            <code>{url}</code>
            <Button
              variant="outline"
              aria-label={copied ? "Indirizzo copiato" : "Copia indirizzo"}
              size="icon"
              onClick={() => void copy()}
            >
              {copied ? <Check /> : <Copy />}
            </Button>
          </div>
        )}
        {message && <p role="status">{message}</p>}
        <p className="footnote">
          Per ritrovarla, scegli “Aggiungi alla schermata Home” nel menu del
          browser. Il codice contiene solo l’indirizzo.
        </p>
      </DialogContent>
    </Dialog>
  );
}
