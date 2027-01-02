package io.github.noye01.kakeibo

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest

/** 決済通知の原文を、画面側が取り込むまで保持する。画面を開いていない間に届いた通知を失わないため */
class NoticeStore private constructor(context: Context) :
    SQLiteOpenHelper(context, "notices.db", null, 1) {

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            "CREATE TABLE notices (id TEXT PRIMARY KEY, package_name TEXT NOT NULL, title TEXT NOT NULL, " +
                "text TEXT NOT NULL, posted_at INTEGER NOT NULL)"
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit

    /** 同じ内容の通知は 1 件にまとめる */
    fun add(packageName: String, title: String, text: String, postedAt: Long) {
        val values = ContentValues().apply {
            put("id", sha256("$packageName|$postedAt|$title|$text"))
            put("package_name", packageName)
            put("title", title)
            put("text", text)
            put("posted_at", postedAt)
        }
        writableDatabase.insertWithOnConflict("notices", null, values, SQLiteDatabase.CONFLICT_IGNORE)
    }

    /** src/domain/notice.ts の RawNotice[] に対応する JSON */
    fun pendingJson(): String {
        val out = JSONArray()
        readableDatabase.rawQuery(
            "SELECT id, package_name, title, text, posted_at FROM notices ORDER BY posted_at", null
        ).use { c ->
            while (c.moveToNext()) {
                out.put(
                    JSONObject()
                        .put("id", c.getString(0))
                        .put("packageName", c.getString(1))
                        .put("title", c.getString(2))
                        .put("text", c.getString(3))
                        .put("postedAt", c.getLong(4))
                )
            }
        }
        return out.toString()
    }

    fun remove(ids: List<String>) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            ids.forEach { db.delete("notices", "id = ?", arrayOf(it)) }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    private fun sha256(s: String) =
        MessageDigest.getInstance("SHA-256").digest(s.toByteArray()).joinToString("") { "%02x".format(it) }

    companion object {
        private const val PREFS = "notices"
        private const val MAIL_HIDDEN_AT = "mailHiddenAt"

        /** Android が内容を隠したため、メールの通知を読めなかった時刻。なければ 0 */
        fun mailHiddenAt(context: Context): Long =
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getLong(MAIL_HIDDEN_AT, 0)

        fun setMailHiddenAt(context: Context, at: Long) =
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putLong(MAIL_HIDDEN_AT, at).apply()

        @Volatile private var instance: NoticeStore? = null

        fun get(context: Context): NoticeStore =
            instance ?: synchronized(this) {
                instance ?: NoticeStore(context.applicationContext).also { instance = it }
            }
    }
}
