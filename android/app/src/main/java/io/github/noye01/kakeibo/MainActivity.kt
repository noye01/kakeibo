package io.github.noye01.kakeibo

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.WindowInsets
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.webkit.WebViewAssetLoader

/** 同梱した画面を表示する。データは WebView の IndexedDB にあるため、読み込み元のオリジンは変えないこと */
class MainActivity : Activity() {
    lateinit var webView: WebView
        private set

    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var pendingSave: String? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val assets = WebViewAssetLoader.Builder()
            .addPathHandler("/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()
        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            addJavascriptInterface(NativeBridge(this@MainActivity), "KakeiboNative")
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                    assets.shouldInterceptRequest(request.url)

                // 同梱した画面以外には移動させない (NativeBridge を外部のページに渡さないため)
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                    request.url.host != WebViewAssetLoader.DEFAULT_DOMAIN
            }
            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(
                    view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams
                ): Boolean {
                    fileCallback?.onReceiveValue(null)
                    fileCallback = callback
                    // 保存元のアプリによって JSON の MIME タイプが異なるため、種類では絞り込まない
                    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                    return launch(intent, REQUEST_OPEN) { fileCallback = null }
                }
            }
        }
        // targetSdk 35 以降は画面全体に描画されるため、システムバーとキーボードの分だけ内側に寄せる
        val root = FrameLayout(this).apply { addView(webView) }
        root.setOnApplyWindowInsetsListener { v, insets ->
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                val i = insets.getInsets(
                    WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime()
                )
                v.setPadding(i.left, i.top, i.right, i.bottom)
                WindowInsets.CONSUMED
            } else {
                v.onApplyWindowInsets(insets)
            }
        }
        setContentView(root)
        webView.loadUrl("https://${WebViewAssetLoader.DEFAULT_DOMAIN}/index.html")
    }

    override fun onStart() {
        super.onStart()
        PaymentNoticeService.onStored = { runOnUiThread(::notifyPage) }
        notifyPage()
    }

    override fun onStop() {
        PaymentNoticeService.onStored = null
        super.onStop()
    }

    override fun onDestroy() {
        webView.destroy()
        super.onDestroy()
    }

    private fun notifyPage() = webView.evaluateJavascript("window.dispatchEvent(new Event('kakeibo:notice'))", null)

    fun saveFile(name: String, mimeType: String, content: String) {
        pendingSave = content
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(mimeType)
            .putExtra(Intent.EXTRA_TITLE, name)
        launch(intent, REQUEST_SAVE) { pendingSave = null }
    }

    private inline fun launch(intent: Intent, request: Int, onFailure: () -> Unit): Boolean =
        try {
            @Suppress("DEPRECATION")
            startActivityForResult(intent, request)
            true
        } catch (_: ActivityNotFoundException) {
            onFailure()
            toast("ファイルを選ぶアプリが見つかりません")
            false
        }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        val uri = data?.data?.takeIf { resultCode == RESULT_OK }
        when (requestCode) {
            REQUEST_OPEN -> {
                fileCallback?.onReceiveValue(uri?.let { arrayOf(it) })
                fileCallback = null
            }
            REQUEST_SAVE -> {
                val content = pendingSave
                pendingSave = null
                if (uri == null) return
                val saved = content != null && runCatching {
                    contentResolver.openOutputStream(uri, "wt")!!.use { it.write(content.toByteArray()) }
                }.isSuccess
                toast(if (saved) "保存しました" else "保存できませんでした。もう一度書き出してください")
            }
        }
    }

    private fun toast(message: String) = Toast.makeText(this, message, Toast.LENGTH_LONG).show()

    private companion object {
        const val REQUEST_OPEN = 1
        const val REQUEST_SAVE = 2
    }
}
