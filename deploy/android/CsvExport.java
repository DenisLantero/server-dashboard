package local.serverspace.client;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebView;
import android.widget.Toast;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/** Transfer one chart export from the trusted origin to a user-selected file. */
final class CsvExport {
    private static final int SAVE = 2;
    private final Activity activity;
    private WebMessagePort port;
    private String pending;

    CsvExport(Activity activity) {
        this.activity = activity;
    }

    void connect(WebView browser, Uri origin) {
        if (pending != null) return;
        close();
        WebMessagePort[] pair = browser.createWebMessageChannel();
        port = pair[0];
        port.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort sender, WebMessage message) {
                if (sender != port) return;
                close();
                String csv = message.getData();
                if (csv == null || csv.length() > 2_000_000 ||
                        !csv.startsWith("timestamp,device,cpu_percent,cpu_scope,")) return;
                pending = csv;
                Intent save = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                        .addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("text/csv")
                        .putExtra(Intent.EXTRA_TITLE, "serverspace.csv");
                activity.startActivityForResult(save, SAVE);
            }
        });
        browser.postWebMessage(new WebMessage("serverspace:export-csv",
                new WebMessagePort[]{pair[1]}), origin);
    }

    void finish(int code, int resultCode, Intent result) {
        if (code != SAVE) return;
        String csv = pending;
        pending = null;
        if (csv == null || resultCode != Activity.RESULT_OK || result == null) return;
        Uri file = result.getData();
        if (file == null || !"content".equals(file.getScheme())) return;
        new Thread(() -> {
            try (OutputStream out = activity.getContentResolver().openOutputStream(file, "wt")) {
                if (out == null) throw new IOException("No output stream");
                out.write(csv.getBytes(StandardCharsets.UTF_8));
            } catch (IOException | SecurityException error) {
                activity.runOnUiThread(() -> Toast.makeText(activity,
                        "Impossibile salvare il file CSV.", Toast.LENGTH_SHORT).show());
            }
        }).start();
    }

    void close() {
        if (port != null) port.close();
        port = null;
    }
}
