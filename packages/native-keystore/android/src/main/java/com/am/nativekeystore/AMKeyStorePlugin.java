package com.am.nativekeystore;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(name = "AMKeyStore")
public class AMKeyStorePlugin extends Plugin {
    private static final String KEY_ALIAS = "com.am.vault.master.v1";
    private static final int GCM_TAG_BITS = 128;

    private SecretKey getOrCreateKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        if (keyStore.containsAlias(KEY_ALIAS)) {
            return (SecretKey) keyStore.getKey(KEY_ALIAS, null);
        }
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .setKeySize(256)
                .build();
        generator.init(spec);
        return generator.generateKey();
    }

    @PluginMethod
    public void encrypt(PluginCall call) {
        String data = call.getString("data");
        if (data == null) {
            call.reject("Missing base64 data");
            return;
        }
        try {
            byte[] plaintext = Base64.decode(data, Base64.NO_WRAP);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey());
            byte[] ciphertext = cipher.doFinal(plaintext);
            java.util.Arrays.fill(plaintext, (byte) 0);
            JSObject result = new JSObject();
            result.put("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP));
            result.put("ciphertext", Base64.encodeToString(ciphertext, Base64.NO_WRAP));
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Android Keystore encryption failed", error);
        }
    }

    @PluginMethod
    public void decrypt(PluginCall call) {
        String ivValue = call.getString("iv");
        String ciphertextValue = call.getString("ciphertext");
        if (ivValue == null || ciphertextValue == null) {
            call.reject("Missing encrypted envelope");
            return;
        }
        try {
            byte[] iv = Base64.decode(ivValue, Base64.NO_WRAP);
            byte[] ciphertext = Base64.decode(ciphertextValue, Base64.NO_WRAP);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), new GCMParameterSpec(GCM_TAG_BITS, iv));
            byte[] plaintext = cipher.doFinal(ciphertext);
            JSObject result = new JSObject();
            result.put("data", Base64.encodeToString(plaintext, Base64.NO_WRAP));
            java.util.Arrays.fill(plaintext, (byte) 0);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Android Keystore decryption failed", error);
        }
    }

    @PluginMethod
    public void deleteKey(PluginCall call) {
        try {
            KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
            keyStore.load(null);
            if (keyStore.containsAlias(KEY_ALIAS)) keyStore.deleteEntry(KEY_ALIAS);
            call.resolve();
        } catch (Exception error) {
            call.reject("Unable to delete Android Keystore key", error);
        }
    }
}
