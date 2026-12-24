package io.github.noye01.kakeibo

import android.content.Context
import android.net.Uri
import org.json.JSONObject
import org.json.JSONTokener
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/**
 * 登録した家計簿サーバーとの通信。アプリの通信はすべてここを通り、画面側は送信先を変えられない。
 * 認証トークンは画面側に渡さない。
 */
class HomeServer(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("home-server", Context.MODE_PRIVATE)

    /** status はサーバーに届かなかった場合に 0 */
    class Response(val status: Int, val body: Any?)

    val isPaired: Boolean get() = prefs.contains(TOKEN)

    fun pair(origin: String, code: String, label: String): Response {
        if (!isAllowedOrigin(origin)) return Response(400, JSONObject().put("error", "登録用の URL が不正です"))
        val request = JSONObject().put("code", code).put("label", label).put("native", true)
        val res = post(origin, "/api/pair", request.toString(), null)
        val paired = res.body as? JSONObject
        val token = paired?.optString("token").orEmpty()
        if (res.status != 200 || paired == null || token.isEmpty()) return res
        prefs.edit().putString(ORIGIN, origin).putString(TOKEN, token).apply()
        return Response(200, JSONObject().put("member", paired.optString("member")))
    }

    fun sync(body: String): Response {
        val origin = prefs.getString(ORIGIN, null)
        val token = prefs.getString(TOKEN, null)
        if (origin == null || token == null) return Response(401, null)
        return post(origin, "/api/sync", body, token)
    }

    /** 自宅の Wi-Fi に接続していて、PC が起動しているか */
    fun isReachable(): Boolean {
        val origin = prefs.getString(ORIGIN, null) ?: return false
        return try {
            val c = open(origin, "/api/health", PROBE_TIMEOUT_MS)
            try {
                c.responseCode == 200
            } finally {
                c.disconnect()
            }
        } catch (_: IOException) {
            false
        }
    }

    private fun open(origin: String, path: String, timeoutMs: Int) =
        (URL(origin + path).openConnection() as HttpURLConnection).apply {
            connectTimeout = timeoutMs
            readTimeout = timeoutMs
            // 転送先に家計データとトークンを送らない
            instanceFollowRedirects = false
            useCaches = false
        }

    private fun post(origin: String, path: String, body: String, token: String?): Response =
        try {
            val c = open(origin, path, TIMEOUT_MS)
            try {
                c.requestMethod = "POST"
                c.doOutput = true
                c.setRequestProperty("Content-Type", "application/json")
                token?.let { c.setRequestProperty("Authorization", "Bearer $it") }
                c.outputStream.use { it.write(body.toByteArray()) }
                val status = c.responseCode
                val text = (if (status < 400) c.inputStream else c.errorStream)?.use { it.readBytes().decodeToString() }
                Response(status, text?.let { runCatching { JSONTokener(it).nextValue() }.getOrNull() })
            } finally {
                c.disconnect()
            }
        } catch (_: IOException) {
            Response(0, null)
        }

    companion object {
        private const val ORIGIN = "origin"
        private const val TOKEN = "token"
        private const val TIMEOUT_MS = 10_000
        private const val PROBE_TIMEOUT_MS = 3_000
        private val ALLOWED_ORIGIN = Regex("""https://[a-z0-9-]+\.duckdns\.org(:\d{1,5})?""")

        fun isAllowedOrigin(origin: String) = ALLOWED_ORIGIN.matches(origin)

        /** QR の画面から渡された kakeibo://pair?origin=…&code=… を、登録用の URL にする。不正なら null */
        fun pairingLink(uri: Uri?): String? {
            if (uri == null || !uri.isHierarchical || uri.scheme != "kakeibo" || uri.host != "pair") return null
            val origin = uri.getQueryParameter("origin")?.takeIf(::isAllowedOrigin) ?: return null
            val code = uri.getQueryParameter("code")?.takeIf { Regex("[A-Z0-9]{10}").matches(it) } ?: return null
            return "$origin/?pair=$code"
        }
    }
}
