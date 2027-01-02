package io.github.noye01.kakeibo

/**
 * Outlook の通知のうち、三井住友カードのデビットの利用のお知らせだけを選ぶ。
 * 差出人の表示は偽装できるため、読み取った内容は支出の記録にしか使わない。
 */
object DebitMail {
    /** src/domain/notice.ts の OUTLOOK、DEBIT_MAIL_SENDER と一致させる */
    const val PACKAGE = "com.microsoft.office.outlook"
    private const val SENDER = "smbc-debit@smbc-card.com"
    private const val SUBJECT = "ご利用のお知らせ【三井住友カード】"

    /** 保存する本文。宛名と注意書きは除く。対象のメールでなければ null */
    fun pick(title: String, text: String, bigText: String?): String? {
        if (!title.trim().equals(SENDER, ignoreCase = true)) return null
        val body = listOfNotNull(bigText, text).map { it.trim() }
        // 件名は、展開した本文の先頭か、折りたたんだ本文のどちらかにある
        if (body.none { it.startsWith(SUBJECT) }) return null
        val full = body.firstOrNull { '◇' in it } ?: return null
        val items = full.indexOf('◇')
        val start = full.indexOf("いつも").takeIf { it in 0 until items } ?: items
        return full.substring(start).substringBefore('※').trim()
    }
}
