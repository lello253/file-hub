package com.filehub.tablet

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.Settings
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import android.webkit.WebView
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import java.io.File

class MainActivity : TauriActivity() {
  private var attachedWebView: WebView? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge(
      statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
      navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT)
    )
    super.onCreate(savedInstanceState)
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    attachedWebView = webView
    webView.setBackgroundColor(Color.parseColor("#070A10"))
    webView.addJavascriptInterface(FileHubNativeBridge(this), "FileHubAndroid")
  }

  override fun onResume() {
    super.onResume()
    val granted = checkAllFilesAccess()
    attachedWebView?.post {
      attachedWebView?.evaluateJavascript(
        "window.dispatchEvent(new CustomEvent('filehub:permission-refresh', { detail: { granted: $granted } }));",
        null
      )
    }
  }

  fun checkAllFilesAccess(): Boolean {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      Environment.isExternalStorageManager()
    } else {
      val readGranted = ContextCompat.checkSelfPermission(
        this,
        Manifest.permission.READ_EXTERNAL_STORAGE
      ) == PackageManager.PERMISSION_GRANTED
      val writeGranted = ContextCompat.checkSelfPermission(
        this,
        Manifest.permission.WRITE_EXTERNAL_STORAGE
      ) == PackageManager.PERMISSION_GRANTED
      readGranted && writeGranted
    }
  }

  fun requestAllFilesAccess(): Boolean {
    runOnUiThread {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        try {
          val intent = Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION).apply {
            data = Uri.parse("package:$packageName")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          }
          startActivity(intent)
        } catch (_: Exception) {
          val fallback = Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          }
          startActivity(fallback)
        }
      } else {
        ActivityCompat.requestPermissions(
          this,
          arrayOf(
            Manifest.permission.READ_EXTERNAL_STORAGE,
            Manifest.permission.WRITE_EXTERNAL_STORAGE
          ),
          1001
        )
      }
    }
    return true
  }

  fun openFileNative(path: String): String {
    val file = File(path)
    if (!file.exists()) {
      return "ERR:File non trovato: $path"
    }

    return try {
      val uri = FileProvider.getUriForFile(
        this,
        "${applicationContext.packageName}.fileprovider",
        file
      )
      val ext = file.extension.lowercase()
      val mimeType = when (ext) {
        "apk" -> "application/vnd.android.package-archive"
        "pdf" -> "application/pdf"
        "zip" -> "application/zip"
        "rar" -> "application/vnd.rar"
        "7z" -> "application/x-7z-compressed"
        "md" -> "text/markdown"
        else -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "*/*"
      }

      val viewIntent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, mimeType)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }

      val chooser = Intent.createChooser(viewIntent, "Apri con").apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }

      runOnUiThread {
        try {
          startActivity(viewIntent)
        } catch (_: Exception) {
          startActivity(chooser)
        }
      }
      "OK"
    } catch (e: Exception) {
      "ERR:${e.message ?: "Impossibile aprire il file"}"
    }
  }

  fun getAndroidApiLevel(): Int = Build.VERSION.SDK_INT

  private class FileHubNativeBridge(private val activity: MainActivity) {
    @JavascriptInterface
    fun checkAllFilesAccess(): Boolean = activity.checkAllFilesAccess()

    @JavascriptInterface
    fun requestAllFilesAccess(): Boolean = activity.requestAllFilesAccess()

    @JavascriptInterface
    fun openFileNative(path: String): String = activity.openFileNative(path)

    @JavascriptInterface
    fun getApiLevel(): Int = activity.getAndroidApiLevel()
  }
}
