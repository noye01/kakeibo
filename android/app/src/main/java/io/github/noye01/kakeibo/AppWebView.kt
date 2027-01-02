package io.github.noye01.kakeibo

import android.annotation.SuppressLint
import android.content.Context
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader

/** 同梱した画面だけを読み込む WebView。データは IndexedDB にあるため、読み込み元のオリジンは変えないこと */
@SuppressLint("SetJavaScriptEnabled", "ViewConstructor")
class AppWebView(context: Context, host: NativeBridge.Host) : WebView(context) {
    init {
        val assets = WebViewAssetLoader.Builder()
            .addPathHandler("/", WebViewAssetLoader.AssetsPathHandler(context))
            .build()
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        // 画面側からは通信させない。同期は HomeServer が行う
        settings.blockNetworkLoads = true
        addJavascriptInterface(NativeBridge(this, host), "KakeiboNative")
        webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                assets.shouldInterceptRequest(request.url)

            // 同梱した画面以外には移動させない (NativeBridge を外部のページに渡さないため)
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                request.url.host != WebViewAssetLoader.DEFAULT_DOMAIN
        }
    }

    fun open(fragment: String = "") = loadUrl("https://${WebViewAssetLoader.DEFAULT_DOMAIN}/index.html$fragment")

    fun dispatch(event: String) = evaluateJavascript("window.dispatchEvent(new Event('$event'))", null)
}
