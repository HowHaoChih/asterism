package dev.asterism.keystore

import android.app.Activity
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.io.FileNotFoundException
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

@TauriPlugin
class KeystorePlugin(activity: Activity) : Plugin(activity) {
    private val directory = activity.applicationContext.noBackupFilesDir

    companion object {
        private const val PROVIDER = "AndroidKeyStore"
        private const val ALIAS = "dev.asterism.secrets.v1"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val IV_BYTES = 12
        private const val TAG_BITS = 128
        private const val MAX_SECRET_BYTES = 8192
        private val lock = Any()
    }

    @Command
    fun read(invoke: Invoke) = withEntry(invoke) { key, file ->
        val encrypted = readFile(file)
        if (encrypted == null) {
            invoke.resolve(JSObject())
        } else {
            val cipher = Cipher.getInstance(TRANSFORMATION)
            val iv = GCMParameterSpec(TAG_BITS, encrypted, 0, IV_BYTES)
            cipher.init(Cipher.DECRYPT_MODE, loadKey(create = false), iv)
            cipher.updateAAD(key.toByteArray(Charsets.US_ASCII))
            val plaintext = cipher.doFinal(encrypted, IV_BYTES, encrypted.size - IV_BYTES)
            try {
                val result = JSObject()
                result.put("value", plaintext.toString(Charsets.UTF_8))
                invoke.resolve(result)
            } finally {
                plaintext.fill(0)
            }
        }
    }

    @Command
    fun write(invoke: Invoke) = withEntry(invoke) { key, file ->
        val value = invoke.getArgs().get("value") as String
        val plaintext = value.toByteArray(Charsets.UTF_8)
        val encrypted = try {
            require(plaintext.size in 1..MAX_SECRET_BYTES && '\u0000' !in value)
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.ENCRYPT_MODE, loadKey(create = true))
            check(cipher.iv.size == IV_BYTES)
            cipher.updateAAD(key.toByteArray(Charsets.US_ASCII))
            cipher.iv + cipher.doFinal(plaintext)
        } finally {
            plaintext.fill(0)
        }

        val output = file.startWrite()
        try {
            output.write(encrypted)
            output.fd.sync()
            file.finishWrite(output)
            // AtomicFile reports rename failures to Logcat rather than to its caller.
            check(readFile(file)?.contentEquals(encrypted) == true)
        } catch (error: Exception) {
            file.failWrite(output)
            throw error
        }
        invoke.resolve()
    }

    @Command
    fun clear(invoke: Invoke) = withEntry(invoke) { _, file ->
        file.delete()
        check(readFile(file) == null)
        invoke.resolve()
    }

    private fun withEntry(invoke: Invoke, operation: (String, AtomicFile) -> Unit) {
        try {
            val key = invoke.getArgs().get("key") as String
            require(key == "github_token" || key == "llm_api_key")
            synchronized(lock) {
                operation(key, AtomicFile(File(directory, "asterism-secrets-v1-$key")))
            }
        } catch (_: Exception) {
            invoke.reject("Android Keystore operation failed.")
        }
    }

    private fun readFile(file: AtomicFile): ByteArray? {
        val stream = try {
            file.openRead()
        } catch (error: FileNotFoundException) {
            if (file.baseFile.exists()) throw error
            return null
        }
        return stream.use {
            val minimum = IV_BYTES + TAG_BITS / 8 + 1L
            check(it.channel.size() in minimum..(minimum + MAX_SECRET_BYTES - 1))
            it.readBytes()
        }
    }

    private fun loadKey(create: Boolean): SecretKey {
        val keyStore = KeyStore.getInstance(PROVIDER).apply { load(null) }
        val key = keyStore.getKey(ALIAS, null)
        if (key != null) return key as SecretKey
        check(create)

        val spec = KeyGenParameterSpec.Builder(
            ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        ).setKeySize(256)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true)
            .build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER).run {
            init(spec)
            generateKey()
        }
    }
}
