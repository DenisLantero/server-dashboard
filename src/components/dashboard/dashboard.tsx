"use client";

import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Workspace } from "@/components/fleet/workspace";
import { Brand } from "@/components/fleet/artwork";
import { InstallApp } from "@/components/fleet/install";
import { androidAutofill, androidClient } from "@/components/fleet/android";
import { accountLabel } from "@/lib/password-manager";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { ArrowRight, Eye, EyeOff, ShieldCheck } from "lucide-react";
import { useDashboard, type DashboardController } from "@/hooks/use-dashboard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
type Controller = DashboardController;

export function Dashboard({ serverId }: { serverId?: string }) {
  const params = useSearchParams();
  const dashboard = useDashboard(!!serverId || params.get("view") === "games");
  const { pending, connectionError, authenticated } = dashboard;
  const target = dashboard.servers.find(
    (s) => s.id === dashboard.confirmation?.server.id,
  );
  const stale =
    !!dashboard.confirmation &&
    (!target?.loaded || target.state !== dashboard.confirmation.server.state);
  if (authenticated === null)
    return (
      <div className="login-page">
        <section className="login-content" role="status">
          <Brand />
          {connectionError ? (
            <>
              <p>Connessione non disponibile.</p>
              <Button onClick={() => void dashboard.refresh()}>Riprova</Button>
            </>
          ) : (
            <>
              <span className="sr-only">Caricamento…</span>
              <Skeleton className="h-20" />
              <Skeleton className="h-11" />
            </>
          )}
        </section>
      </div>
    );
  if (!authenticated) return <Login dashboard={dashboard} />;
  return (
    <>
      <Workspace serverId={serverId} dashboard={dashboard} />
      <AlertDialog
        open={dashboard.confirmation !== null}
        onOpenChange={(open) => {
          if (!open) dashboard.setConfirmation(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {dashboard.confirmation?.action === "stop"
                ? "Arrestare"
                : "Riavviare"}{" "}
              {dashboard.confirmation?.server.name}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {stale
                ? "Stato cambiato. Annulla e controlla i dati."
                : "I giocatori connessi verranno disconnessi."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annulla</AlertDialogCancel>
            <AlertDialogAction
              disabled={pending !== null || connectionError || stale}
              onClick={() => {
                if (dashboard.confirmation && target && !stale)
                  void dashboard.perform(target, dashboard.confirmation.action);
              }}
            >
              Conferma
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function Login({ dashboard }: { dashboard: Controller }) {
  const [show, setShow] = useState(false);
  const native = androidAutofill();
  function submit(form: HTMLFormElement | null) {
    if (!form?.reportValidity()) return;
    setShow(false);
    void dashboard.login(form);
  }
  const [remember, setRemember] = useState(
    () =>
      androidClient() ||
      window.matchMedia("(display-mode: standalone)").matches,
  );
  return (
    <main className="login-page">
      <section className="login-content">
        <Brand />
        <div>
          <h1>Accedi a Serverspace</h1>
          <p>Gestisci i dispositivi della tua rete locale.</p>
        </div>
        <form
          id="login"
          method="post"
          autoComplete="on"
          onSubmit={(event) => {
            event.preventDefault();
            submit(event.currentTarget);
          }}
          onKeyDown={(event) => {
            // A WebView can commit autofill on native submit before a rejected
            // sign-in returns. Defer that signal until authentication succeeds.
            if (
              native &&
              event.key === "Enter" &&
              event.target instanceof HTMLInputElement &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              submit(event.currentTarget);
            }
          }}
        >
          <input
            type="text"
            className="hidden"
            name="username"
            id="username"
            autoComplete="username"
            defaultValue={accountLabel}
            tabIndex={-1}
          />
          <FieldGroup>
            <Field data-invalid={!!dashboard.loginError || undefined}>
              <FieldLabel htmlFor="password">
                Password della dashboard
              </FieldLabel>
              <div className="password-field">
                <Input
                  id="password"
                  name="password"
                  type={show ? "text" : "password"}
                  autoComplete="current-password"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="go"
                  required
                  aria-invalid={!!dashboard.loginError}
                  aria-describedby={
                    dashboard.loginError ? "login-error" : undefined
                  }
                />
                <Button
                  variant="ghost"
                  type="button"
                  size="icon"
                  aria-label={show ? "Nascondi password" : "Mostra password"}
                  onClick={() => setShow((v) => !v)}
                >
                  {show ? <EyeOff /> : <Eye />}
                </Button>
              </div>
              {dashboard.loginError && (
                <p id="login-error" role="alert" className="danger text-sm">
                  {dashboard.loginError}
                </p>
              )}
            </Field>
            <label className="remember-login">
              <input
                type="checkbox"
                name="remember"
                checked={remember}
                onChange={(event) => setRemember(event.target.checked)}
              />
              Resta connesso per 90 giorni
            </label>
            <Button
              type={native ? "button" : "submit"}
              onClick={
                native ? (event) => submit(event.currentTarget.form) : undefined
              }
              size="lg"
              className="w-full h-11"
              disabled={dashboard.loginBusy}
            >
              {dashboard.loginBusy ? "Accesso…" : "Accedi"}
              <ArrowRight data-icon="inline-end" />
            </Button>
          </FieldGroup>
        </form>
        <small>
          <ShieldCheck aria-hidden="true" />
          {remember
            ? "Solo su un dispositivo personale."
            : "Sessione privata · fino a 12 ore"}
        </small>
        <InstallApp />
      </section>
    </main>
  );
}
