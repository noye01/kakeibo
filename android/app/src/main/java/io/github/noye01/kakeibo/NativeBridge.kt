package io.github.noye01.kakeibo

import android.app.NotificationManager
import android.content.ComponentName
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.webkit.JavascriptInterface
import org.json.JSONArray

/** 画面側 (src/native.ts) に公開する機能。呼び出しは WebView の専用スレッドで行われる */
class NativeBridge(private val activity: MainActivity) {
    private val store = NoticeStore.get(activity)

    @JavascriptInterface
    fun pendingNotices(): String = store.pendingJson()

    @JavascriptInterface
    fun ackNotices(idsJson: String) {
        val ids = JSONArray(idsJson)
        store.remove(List(ids.length()) { ids.getString(it) })
    }

    @JavascriptInterface
    fun hasNoticeAccess(): Boolean =
        activity.getSystemService(NotificationManager::class.java)
            .isNotificationListenerAccessGranted(ComponentName(activity, PaymentNoticeService::class.java))

    @JavascriptInterface
    fun openNoticeSettings() = open(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))

    @JavascriptInterface
    fun openAppSettings() = open(
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", activity.packageName, null))
    )

    @JavascriptInterface
    fun saveFile(name: String, mimeType: String, content: String) =
        activity.runOnUiThread { activity.saveFile(name, mimeType, content) }

    private fun open(intent: Intent) = activity.runOnUiThread { activity.startActivity(intent) }
}
