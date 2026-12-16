# Serverspace per Android

L’app apre la dashboard senza la barra del browser. Usa Android System WebView e si collega a un solo indirizzo HTTPS della LAN. Richiede Android 8 o successivo e una versione aggiornata di WebView. Su [Android 17 e versioni successive](https://developer.android.com/privacy-and-security/local-network-permission) consenti l’accesso alla rete locale quando richiesto.

L’APK contiene l’indirizzo del server e il certificato pubblico della CA locale. L’app usa questa CA soltanto per le proprie connessioni. Se il certificato del server non è valido, l’app interrompe il collegamento. La prima apertura richiede la password della dashboard. Per salvare un grafico in CSV, scegli la destinazione nel selettore di file di Android.

## Salvare la password

La versione 1.1 avvisa il [servizio di compilazione automatica di Android](<https://developer.android.com/reference/android/view/autofill/AutofillManager#commit()>) dopo un accesso riuscito. Il gestore scelto sul telefono decide se proporre il salvataggio. L’app usa **Serverspace** come nome dell’account.

1. Nelle impostazioni di Android verifica che Google sia il servizio preferito per la compilazione automatica.
2. Apri le [impostazioni del Gestore delle password di Google](https://support.google.com/accounts/answer/6197437?co=GENIE.Platform%3DAndroid&hl=it). Attiva la richiesta di salvataggio delle password.
3. Controlla l’elenco dei siti e delle app esclusi. Rimuovi Serverspace o l’indirizzo della dashboard se presente.
4. Accedi alla dashboard e scegli **Salva** se Android mostra la richiesta.

L’opzione **Resta connesso per 90 giorni** controlla la [durata della sessione](../../README.md#durata-dellaccesso). Puoi rifiutare il salvataggio della password e mantenere la sessione. Per aggiornare un’app già installata apri il nuovo APK e scegli **Aggiorna**.

## Prepara il primo APK

Sul computer di sviluppo servono Python 3, OpenSSL 3, JDK 21 e Android SDK con i pacchetti `platforms;android-37.0` e `build-tools;37.0.0`. Imposta `ANDROID_HOME` sulla directory dell’SDK e aggiungi al `PATH` gli eseguibili del JDK.

Copia dal server tramite SSH i due certificati pubblici della [configurazione HTTPS](../termux/README.md#certificato-per-chrome-su-android) nella directory `public-https` usata sotto. Servono `cert.pem` in formato PEM e `serverspace-ca.crt` in formato DER. Sostituisci l’IP e la porta dell’esempio e avvia la compilazione dalla radice del progetto.

```sh
umask 077
base="$HOME/.local/share/server-dashboard"
out="$base/android-1"
python3 -IB deploy/android/build.py --init-key \
  https://192.168.1.20:29080 "$base/public-https" "$base/android-signing" "$out"
"$ANDROID_HOME/build-tools/37.0.0/apksigner" verify --verbose --print-certs "$out/serverspace.apk"
sha256sum "$out/serverspace.apk"
```

[Lo script](build.py) controlla che la CA e l’IP corrispondano al certificato del server, compila l’app e verifica la firma. Usa `--init-key` soltanto alla prima compilazione. Conserva una copia protetta della directory `android-signing` fuori dal repository. La chiave privata e la password di firma restano sul computer di sviluppo.

## Pubblica e installa

Copia soltanto l’APK e la sua impronta in `DASHBOARD_DATA_DIR`. Per il layout Termux, sostituisci `telefono` con l’alias SSH del server.

```sh
tar -C "$out" -cf - serverspace.apk serverspace.apk.sha256 |
  ssh telefono 'umask 077 && cd ~/server/serverspace/local && tar -xf -'
```

Il [download](../../src/app/serverspace.apk/route.ts) risponde a `/serverspace.apk` anche prima dell’accesso. Mantieni il server sulla LAN. Se manca un file o l’impronta non corrisponde, il server risponde con HTTP 404. La pubblicazione dei due file non richiede un riavvio.

1. Sul telefono apri `/?install=1` sulla dashboard tramite HTTPS e tocca **Scarica l’app Android**.
2. Confronta l’impronta SHA-256 del file scaricato con quella ottenuta sul computer di sviluppo.
3. Apri il file, conferma l’installazione e avvia **Serverspace** dall’elenco delle app. Puoi rimuovere l’eventuale scorciatoia di Chrome.

## Aggiornamenti

Le modifiche alla dashboard sono visibili alla riapertura dell’app. Se cambia l’IP, la porta, la CA o il codice Android, incrementa `android:versionCode` in [AndroidManifest.xml](AndroidManifest.xml) e aggiorna `android:versionName`. Compila con la stessa directory di firma, senza `--init-key`, scegliendo una nuova directory di uscita. Verifica che l’impronta del firmatario sia la stessa prima di distribuire l’aggiornamento.
