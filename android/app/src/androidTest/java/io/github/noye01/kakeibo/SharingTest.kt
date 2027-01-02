package io.github.noye01.kakeibo

import android.content.Intent
import android.net.Uri
import android.webkit.WebView
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

@RunWith(AndroidJUnit4::class)
class SharingTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext

    private fun link(origin: String, code: String = "ABCDEFGHJK"): Uri =
        Uri.Builder().scheme("kakeibo").authority("pair")
            .appendQueryParameter("origin", origin).appendQueryParameter("code", code).build()

    @Test
    fun 登録用のリンクは家計簿サーバーの形式だけを受け付ける() {
        assertEquals(
            "https://my-home.duckdns.org:8443/?pair=ABCDEFGHJK",
            HomeServer.pairingLink(link("https://my-home.duckdns.org:8443"))
        )
        for (origin in listOf(
            "http://my-home.duckdns.org:8443", "https://evil.example", "https://evil.example/.duckdns.org",
            "https://a.duckdns.org@evil.example", "https://a.duckdns.org:8443/path"
        )) assertNull(origin, HomeServer.pairingLink(link(origin)))
        assertNull(HomeServer.pairingLink(link("https://my-home.duckdns.org", "a&b")))
        assertNull(HomeServer.pairingLink(Uri.parse("mailto:a")))
    }

    @Test
    fun QRから開くと共有先を確認し接続できなければ理由を表示する() {
        val intent = Intent(Intent.ACTION_VIEW, link("https://kakeibo-test-unreachable.duckdns.org:1"))
            .setClass(context, MainActivity::class.java)
        ActivityScenario.launch<MainActivity>(intent).use { scenario ->
            waitUntil("確認が表示されない") { eval(scenario, "document.body.innerText").contains("kakeibo-test-unreachable.duckdns.org:1") }
            eval(scenario, "[...document.querySelectorAll('button')].find(b => b.textContent === '共有する').click()")
            waitUntil("失敗が表示されない") { eval(scenario, "document.body.innerText").contains("接続できません") }
        }
    }

    @Test
    fun 画面を表示しない同期が完了を知らせる() {
        val done = CountDownLatch(1)
        lateinit var webView: WebView
        instrumentation.runOnMainSync {
            webView = AppWebView(context, object : NativeBridge.Host {
                override fun onBackgroundDone() = done.countDown()
            }).apply { open("#background") }
        }
        assertTrue(done.await(30, TimeUnit.SECONDS))
        instrumentation.runOnMainSync { webView.destroy() }
    }

    private fun eval(scenario: ActivityScenario<MainActivity>, script: String): String {
        var text = ""
        val latch = CountDownLatch(1)
        scenario.onActivity { a ->
            a.webView.evaluateJavascript(script) {
                text = it.orEmpty()
                latch.countDown()
            }
        }
        latch.await(10, TimeUnit.SECONDS)
        return text
    }

    private fun waitUntil(message: String, condition: () -> Boolean) {
        val deadline = System.currentTimeMillis() + 30_000
        while (System.currentTimeMillis() < deadline) {
            if (condition()) return
            Thread.sleep(500)
        }
        throw AssertionError(message)
    }
}
