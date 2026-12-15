import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.Security;
import java.util.Arrays;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** One authenticated envelope for this app. Operate on private pipes only. */
public final class DashboardKeys {
    private static final String PROVIDER = "AndroidKeyStore";
    private static final String ALIAS = "serverspace-v1";

    private static SecretKey load(boolean create) throws Exception {
        // app_process runs outside an Activity on Android 12.
        if (Security.getProvider(PROVIDER) == null) {
            Class.forName("android.security.keystore2.AndroidKeyStoreProvider")
                .getMethod("install").invoke(null);
        }
        KeyStore store = KeyStore.getInstance(PROVIDER);
        store.load(null);
        if (store.containsAlias(ALIAS)) return (SecretKey) store.getKey(ALIAS, null);
        if (!create) throw new IOException();
        KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER);
        gen.init(new KeyGenParameterSpec.Builder(ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256).build());
        return gen.generateKey();
    }

    private static byte[] transform(boolean seal, byte[] input) throws Exception {
        SecretKey key = load(seal);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        if (seal) {
            cipher.init(Cipher.ENCRYPT_MODE, key);
        } else {
            if (input.length <= 28) throw new IOException();
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, input, 0, 12));
        }
        cipher.updateAAD(ALIAS.getBytes(StandardCharsets.US_ASCII));
        if (!seal) return cipher.doFinal(input, 12, input.length - 12);
        byte[] iv = cipher.getIV();
        if (iv.length != 12) throw new IOException();
        ByteArrayOutputStream envelope = new ByteArrayOutputStream();
        envelope.write(iv);
        envelope.write(cipher.doFinal(input));
        return envelope.toByteArray();
    }

    public static void main(String[] args) {
        try {
            if (System.console() != null || android.os.Process.myUid() < 10000 ||
                args.length != 1 || !(args[0].equals("seal") || args[0].equals("open")))
                throw new IOException();
            ByteArrayOutputStream input = new ByteArrayOutputStream();
            byte[] buf = new byte[2048];
            int count;
            while ((count = System.in.read(buf)) != -1) {
                if (input.size() + count > 32768) throw new IOException();
                input.write(buf, 0, count);
            }
            if (input.size() == 0) throw new IOException();
            byte[] output = transform(args[0].equals("seal"), input.toByteArray());
            System.out.write(output);
            System.out.flush();
            Arrays.fill(output, (byte) 0);
        } catch (Exception e) {
            System.err.println("Dashboard key operation failed: " + e.getClass().getSimpleName());
            System.exit(1);
        }
    }
}
