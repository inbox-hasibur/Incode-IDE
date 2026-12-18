package dev.incode.ide

import android.app.Activity
import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

@InvokeArg
class SecretKeyArgs {
    lateinit var key: String
}

@InvokeArg
class SecretWriteArgs {
    lateinit var key: String
    var value: String = ""
}

/**
 * Tauri 2.0 Mobile `@TauriPlugin` wrapping Android Keystore AES-256-GCM encryption to back
 * Rust's `SecretStore` (`get`, `set`, `delete`, `status`) on Android without storing plaintext
 * API keys or GitHub tokens inside workspace files or plain SharedPreferences.
 */
@TauriPlugin
class IncodeVaultPlugin(private val activity: Activity) : Plugin(activity) {

    companion object {
        private const val KEYSTORE_PROVIDER = "AndroidKeyStore"
        private const val KEY_ALIAS = "incode_ide_vault_master_key"
        private const val PREFS_NAME = "incode_encrypted_secrets"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
    }

    private fun prefs() = activity.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    private fun getOrCreateKey(): SecretKey {
        val keyStore = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
        (keyStore.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }

        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER)
        val spec = KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        generator.init(spec)
        return generator.generateKey()
    }

    fun get(key: String): String? {
        val encoded = prefs().getString(key, null) ?: return null
        val combined = Base64.decode(encoded, Base64.NO_WRAP)
        val ivLen = combined[0].toInt() and 0xFF
        val iv = combined.copyOfRange(1, 1 + ivLen)
        val ciphertext = combined.copyOfRange(1 + ivLen, combined.size)
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(128, iv))
        return String(cipher.doFinal(ciphertext), Charsets.UTF_8)
    }

    fun set(key: String, plaintext: String) {
        if (plaintext.isBlank()) {
            delete(key)
            return
        }
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
        val iv = cipher.iv
        val encrypted = cipher.doFinal(plaintext.toByteArray(Charsets.UTF_8))
        val combined = ByteArray(1 + iv.size + encrypted.size)
        combined[0] = iv.size.toByte()
        System.arraycopy(iv, 0, combined, 1, iv.size)
        System.arraycopy(encrypted, 0, combined, 1 + iv.size, encrypted.size)
        val encoded = Base64.encodeToString(combined, Base64.NO_WRAP)
        prefs().edit().putString(key, encoded).apply()
    }

    fun delete(key: String) {
        prefs().edit().remove(key).apply()
    }

    @Command
    fun getSecret(invoke: Invoke) {
        val args = invoke.parseArgs(SecretKeyArgs::class.java)
        val ret = JSObject()
        ret.put("value", get(args.key))
        invoke.resolve(ret)
    }

    @Command
    fun setSecret(invoke: Invoke) {
        val args = invoke.parseArgs(SecretWriteArgs::class.java)
        set(args.key, args.value)
        invoke.resolve()
    }

    @Command
    fun deleteSecret(invoke: Invoke) {
        val args = invoke.parseArgs(SecretKeyArgs::class.java)
        delete(args.key)
        invoke.resolve()
    }

    @Command
    fun secretStatus(invoke: Invoke) {
        val ret = JSObject()
        ret.put("gemini_api_key", !get("gemini_api_key").isNullOrBlank())
        ret.put("openrouter_api_key", !get("openrouter_api_key").isNullOrBlank())
        ret.put("custom_openai_api_key", !get("custom_openai_api_key").isNullOrBlank())
        ret.put("github_token", !get("github_token").isNullOrBlank())
        invoke.resolve(ret)
    }
}
