package io.github.noye01.kakeibo

import android.app.NotificationManager
import android.content.ComponentName
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.webkit.JavascriptInterface
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors

/** 画面側 (src/native.ts) に公開する機能。呼び出しは WebView の専用スレッドで行われる */
class NativeBridge(private val webView: AppWebView, private val host: Host) {
    /** 画面を表示しているかどうかで異なる処理。メインスレッドで呼ばれる */
    interface Host {
        fun openSettings(intent: Intent) = Unit
        fun saveFile(name: String, mimeType: String, content: String) = Unit
        fun onBackgroundDone() = Unit
    }

    private val context = webView.context.applicationContext
    private val store = NoticeStore.get(context)
    private val server = HomeServer(context)

    @JavascriptInterface
    fun pendingNotices(): String = store.pendingJson()

    @JavascriptInterface
    fun ackNotices(idsJson: String) {
        val ids = JSONArray(idsJson)
        store.remove(List(ids.length()) { ids.getString(it) })
    }

    @JavascriptInterface
    fun hasNoticeAccess(): Boolean =
        context.getSystemService(NotificationManager::class.java)
            .isNotificationListenerAccessGranted(ComponentName(context, PaymentNoticeService::class.java))

    @JavascriptInterface
    fun openNoticeSettings() = open(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))

    @JavascriptInterface
    fun openAppSettings() = open(
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
    )

    @JavascriptInterface
    fun saveFile(name: String, mimeType: String, content: String) = onMain { host.saveFile(name, mimeType, content) }

    @JavascriptInterface
    fun pair(requestId: String, origin: String, code: String, label: String) = respond(requestId) {
        server.pair(origin, code, label).also { if (it.status == 200) SyncJobService.schedule(context) }
    }

    @JavascriptInterface
    fun sync(requestId: String, body: String) = respond(requestId) { server.sync(body) }

    @JavascriptInterface
    fun discardPhoto() = PhotoFile.discard(context)

    @JavascriptInterface
    fun takePairingLink(): String = synchronized(Companion) { pairingLink.also { pairingLink = "" } }

    @JavascriptInterface
    fun backgroundDone() = onMain { host.onBackgroundDone() }

    private fun open(intent: Intent) = onMain { host.openSettings(intent) }

    private fun onMain(action: () -> Unit) = context.mainExecutor.execute(action)

    private fun respond(requestId: String, action: () -> HomeServer.Response) = network.execute {
        val res = action()
        val detail = JSONObject().put("requestId", requestId).put("status", res.status).put("body", res.body ?: JSONObject.NULL)
        onMain {
            webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('kakeibo:response', { detail: $detail }))", null)
        }
    }

    companion object {
        private val network = Executors.newSingleThreadExecutor()

        /** 画面側がまだ受け取っていない登録用の URL */
        private var pairingLink = ""

        fun offerPairingLink(link: String) = synchronized(this) { pairingLink = link }
    }
}
