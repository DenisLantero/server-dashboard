package local.serverspace.client;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.View;
import android.view.WindowInsets;
import android.view.autofill.AutofillManager;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebMessage;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.TextView;

import java.io.ByteArrayInputStream;
import java.util.Collections;

/** A single-origin app. Launcher intents can never supply a destination. */
public final class MainActivity extends Activity {
    private static final int LAN = 1;
    private WebView browser;
    private Uri origin;
    private View progress;
    private View recovery;
    private boolean settingsOpen;
    private final CsvExport export = new CsvExport(this);

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        setContentView(R.layout.dashboard);
        origin = Uri.parse(getString(R.string.origin));
        progress = findViewById(R.id.progress);
        recovery = findViewById(R.id.recovery);
        browser = findViewById(R.id.dashboard);
        browser.setBackgroundColor(getColor(R.color.surface));
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            findViewById(R.id.root).setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets edges = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(edges.left, edges.top, edges.right, edges.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        }
        WebSettings settings = browser.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setGeolocationEnabled(false);
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setSupportMultipleWindows(true);
        settings.setUserAgentString(settings.getUserAgentString() + " ServerspaceAndroid/2");
        CookieManager.getInstance().setAcceptThirdPartyCookies(browser, false);
        browser.setWebViewClient(new Client());
        if (permitted()) load();
        else requestPermissions(new String[]{Manifest.permission.ACCESS_LOCAL_NETWORK}, LAN);
    }

    private boolean permitted() {
        return Build.VERSION.SDK_INT < 37 ||
                checkSelfPermission(Manifest.permission.ACCESS_LOCAL_NETWORK) == PackageManager.PERMISSION_GRANTED;
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == LAN) load();
    }

    @Override protected void onResume() {
        super.onResume();
        if (settingsOpen) {
            settingsOpen = false;
            load();
        }
    }

    @Override protected void onPause() {
        super.onPause();
        // Persist the WebView's own cookies, including a sign-out deletion.
        CookieManager.getInstance().flush();
    }

    private void commitLogin(WebView view) {
        // The dashboard signs in without a page navigation. Tell Android the
        // form was accepted while the fields are still part of the WebView.
        try {
            AutofillManager manager = getSystemService(AutofillManager.class);
            if (manager != null && manager.isEnabled()) manager.commit();
        } catch (IllegalStateException | SecurityException unavailable) {
            // Autofill is optional. Continue with the authenticated session.
        }
        view.postWebMessage(new WebMessage("serverspace:login-committed"), origin);
    }

    private void load() {
        if (!permitted()) {
            problem("Accesso alla rete locale",
                    "Per collegarti al server di casa, consenti a Serverspace di accedere alla rete locale.",
                    "Apri impostazioni", () -> {
                        settingsOpen = true;
                        startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                                Uri.parse("package:" + getPackageName())));
                    });
            return;
        }
        recovery.setVisibility(View.GONE);
        progress.setVisibility(View.VISIBLE);
        browser.loadUrl(origin + "/");
    }

    private void problem(String title, String detail, String action, Runnable next) {
        progress.setVisibility(View.GONE);
        browser.setVisibility(View.INVISIBLE);
        recovery.setVisibility(View.VISIBLE);
        ((TextView) findViewById(R.id.problem)).setText(title);
        ((TextView) findViewById(R.id.detail)).setText(detail);
        Button retry = findViewById(R.id.retry);
        retry.setText(action);
        retry.setOnClickListener(v -> next.run());
    }

    private void offline(boolean certificate) {
        if (recovery.getVisibility() == View.VISIBLE) return;
        problem(certificate ? "Certificato non valido" : "Dashboard non raggiungibile",
                certificate ? "Controlla la data del telefono e il certificato del server di casa."
                        : "Collegati al Wi-Fi di casa e controlla che il server sia acceso.",
                "Riprova", this::load);
    }

    private boolean trusted(Uri uri) {
        return "https".equals(uri.getScheme())
                && origin.getEncodedAuthority().equals(uri.getEncodedAuthority());
    }

    private final class Client extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (request.isForMainFrame() && view.getUrl() != null && trusted(Uri.parse(view.getUrl()))) {
                String destination = request.getUrl().toString();
                if ("serverspace:login-complete".equals(destination)) {
                    commitLogin(view);
                    return true;
                }
                if (request.hasGesture() && "serverspace:export-csv".equals(destination)) {
                    export.connect(view, origin);
                    return true;
                }
            }
            return !trusted(request.getUrl());
        }

        @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            if (trusted(request.getUrl())) return null;
            return new WebResourceResponse("text/plain", "utf-8", 403, "Forbidden",
                    Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
        }

        @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) offline(error.getErrorCode() == ERROR_FAILED_SSL_HANDSHAKE);
        }

        @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse error) {
            if (request.isForMainFrame()) offline(false);
        }

        @Override public void onReceivedSslError(WebView view, android.webkit.SslErrorHandler handler,
                                                 android.net.http.SslError error) {
            handler.cancel();
            offline(true);
        }

        @Override public void onPageFinished(WebView view, String url) {
            if (recovery.getVisibility() == View.VISIBLE || !trusted(Uri.parse(url))) return;
            progress.setVisibility(View.GONE);
            view.setVisibility(View.VISIBLE);
        }

        @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            problem("Serverspace si è interrotto", "Riapri la dashboard per continuare.",
                    "Riapri", MainActivity.this::recreate);
            return true;
        }
    }

    private void back() {
        if (browser.isShown() && browser.canGoBack()) browser.goBack();
        else moveTaskToBack(true);
    }

    @Override public void onBackPressed() {
        back();
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent result) {
        super.onActivityResult(requestCode, resultCode, result);
        export.finish(requestCode, resultCode, result);
    }

    @Override protected void onDestroy() {
        export.close();
        ((android.view.ViewGroup) browser.getParent()).removeView(browser);
        browser.destroy();
        super.onDestroy();
    }
}
