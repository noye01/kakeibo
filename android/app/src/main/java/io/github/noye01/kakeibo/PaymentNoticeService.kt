package io.github.noye01.kakeibo

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

/** 決済アプリの通知と、デビットの利用を知らせるメールの通知だけを保存する。それ以外の通知は内容を読まずに捨てる */
class PaymentNoticeService : NotificationListenerService() {

    /** 停止中に届いて残っている通知を取り込む。処理済みの通知は画面側で重複として除かれる */
    override fun onListenerConnected() {
        activeNotifications?.forEach(::store)
    }

    override fun onNotificationPosted(sbn: StatusBarNotification) = store(sbn)

    private fun store(sbn: StatusBarNotification) {
        val isMail = sbn.packageName == DebitMail.PACKAGE
        if (!isMail && sbn.packageName !in PACKAGES) return
        val n = sbn.notification
        if (n.flags and Notification.FLAG_GROUP_SUMMARY != 0) return
        val title = n.extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
        val bigText = n.extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()
        val shortText = n.extras.getCharSequence(Notification.EXTRA_TEXT)?.toString().orEmpty()
        if (isMail && shortText.isNotEmpty() && shortText == hiddenText) NoticeStore.setMailHiddenAt(this, sbn.postTime)
        val text = if (isMail) DebitMail.pick(title, shortText, bigText) ?: return else bigText ?: shortText
        if (title.isBlank() && text.isBlank()) return
        // 通知が更新されても変わらない時刻を優先し、同じ支払いの二重登録を防ぐ
        val postedAt = if (n.`when` > 0) n.`when` else sbn.postTime
        NoticeStore.get(this).add(sbn.packageName, title, text, postedAt)
        onStored?.invoke()
    }

    /** Android 15 以降が、確認コードを含むとみなした通知の本文と置き換える文言 */
    private val hiddenText: String? by lazy {
        val id = resources.getIdentifier("redacted_notification_message", "string", "android")
        if (id == 0) null else getString(id)
    }

    companion object {
        /** src/domain/notice.ts の SOURCE_BY_PACKAGE と OSAIFU に一致させる */
        private val PACKAGES = setOf(
            "jp.ne.paypay.android.app",
            "com.smbc_card.vpass",
            "jp.co.smbc.direct",
            "com.felicanetworks.mfm.main",
            BuildConfig.TEST_NOTICE_PACKAGE,
        ) - ""

        /** 画面を開いている間だけ設定される */
        @Volatile var onStored: (() -> Unit)? = null
    }
}
