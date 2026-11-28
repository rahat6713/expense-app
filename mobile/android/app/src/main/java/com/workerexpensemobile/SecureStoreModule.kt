package com.workerexpensemobile

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class SecureStoreModule(private val reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {
  override fun getName() = "SecureStore"
  override fun getConstants(): Map<String, Any> = mapOf("apiBaseUrl" to BuildConfig.API_BASE_URL)
  private val androidKeyStore = "AndroidKeyStore"
  private val keyAlias = "WorkerExpenseSecureKey"

  private fun getKey(): SecretKey {
    val ks = KeyStore.getInstance(androidKeyStore).apply { load(null) }
    ks.getKey(keyAlias, null)?.let { return it as SecretKey }
    val kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, androidKeyStore)
    val spec = KeyGenParameterSpec.Builder(keyAlias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setKeySize(256)
      .build()
    kg.init(spec)
    return kg.generateKey()
  }

  @ReactMethod fun setItem(key: String, value: String, promise: Promise) {
    try {
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.ENCRYPT_MODE, getKey())
      val encrypted = cipher.doFinal(value.toByteArray(Charsets.UTF_8))
      val encoded = Base64.encodeToString(cipher.iv + encrypted, Base64.NO_WRAP)
      reactContext.getSharedPreferences("secure_store_encrypted", android.content.Context.MODE_PRIVATE).edit().putString(key, encoded).apply()
      promise.resolve(true)
    } catch (e: Exception) { promise.reject("SECURE_STORE_ERROR", e) }
  }

  @ReactMethod fun getItem(key: String, promise: Promise) {
    try {
      val encoded = reactContext.getSharedPreferences("secure_store_encrypted", android.content.Context.MODE_PRIVATE).getString(key, null) ?: return promise.resolve(null)
      val bytes = Base64.decode(encoded, Base64.NO_WRAP)
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      val iv = bytes.copyOfRange(0, 12)
      val encrypted = bytes.copyOfRange(12, bytes.size)
      cipher.init(Cipher.DECRYPT_MODE, getKey(), GCMParameterSpec(128, iv))
      promise.resolve(String(cipher.doFinal(encrypted), Charsets.UTF_8))
    } catch (e: Exception) { promise.reject("SECURE_STORE_ERROR", e) }
  }

  @ReactMethod fun removeItem(key: String, promise: Promise) {
    reactContext.getSharedPreferences("secure_store_encrypted", android.content.Context.MODE_PRIVATE).edit().remove(key).apply()
    promise.resolve(true)
  }

}
