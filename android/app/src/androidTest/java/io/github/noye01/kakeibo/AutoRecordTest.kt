package io.github.noye01.kakeibo

import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

@RunWith(AndroidJUnit4::class)
class AutoRecordTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val store = NoticeStore.get(context)
    private val listener = "${context.packageName}/${PaymentNoticeService::class.java.name}"

    @Before
    fun clear() = store.writableDatabase.run { delete("notices", null, null); Unit }

    @After
    fun revoke() {
        shell("cmd notification disallow_listener $listener")
    }

    @Test
    fun 許可した送信元の通知を保存する() {
        shell("cmd notification allow_listener $listener")
        waitUntil("通知が保存されない") {
            shell("cmd notification post -t Title kakeibo-test Body")
            store.pendingJson().contains("Body")
        }
    }

    @Test
    fun 画面を閉じている間に届いた決済通知を登録し処理済みにする() {
        store.add(PAYPAY, "取引が完了しました", "金額：1,234円\n店舗名：テストカフェ\n取引番号：T${System.nanoTime()}", now())
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            waitUntil("画面に反映されない") { pageText(scenario).contains("テストカフェ") }
            assertTrue(pageText(scenario).contains("1,234"))
            waitUntil("処理済みにならない") { store.pendingJson() == "[]" }
        }
    }

    @Test
    fun 画面を開いている間に届いた決済通知をすぐに登録する() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            waitUntil("画面が表示されない") { pageText(scenario).contains("最近の記録") }
            store.add(PAYPAY, "取引が完了しました", "金額：567円\n店舗名：即時ストア\n取引番号：T${System.nanoTime()}", now())
            PaymentNoticeService.onStored!!.invoke()
            waitUntil("画面に反映されない") { pageText(scenario).contains("即時ストア") }
        }
    }

    @Test
    fun モバイルSuicaの入場と出場の通知から運賃を登録する() {
        store.add(OSAIFU, "モバイルSuica", "支払いなし 残高:5,000円", now() - 60_000)
        store.add(OSAIFU, "モバイルSuica", "-211円 残高:4,789円", now())
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            waitUntil("画面に反映されない") { pageText(scenario).contains("Suica の運賃") }
            assertTrue(pageText(scenario).contains("211"))
        }
    }

    @Test
    fun デビットの利用のメールだけを選び宛名と注意書きを除く() {
        val sender = "smbc-debit@smbc-card.com"
        val subject = "ご利用のお知らせ【三井住友カード】"
        val items = "◇利用日 ：2027/02/10 09:10:11 ◇利用先 ：テストマート ◇利用金額：700円 ◇承認番号：000000"
        val body = "見本 太郎 様 いつもＯｌｉｖｅフレキシブルペイをご利用頂きありがとうございます。 $items ※注意書き"
        val kept = "いつもＯｌｉｖｅフレキシブルペイをご利用頂きありがとうございます。 $items"
        assertEquals(kept, DebitMail.pick(sender, "$subject\n$body", null))
        assertEquals(kept, DebitMail.pick(sender, subject, "$subject\n$body"))
        assertEquals(kept, DebitMail.pick(sender, subject, body))
        assertNull(DebitMail.pick("友人", "$subject\n$body", null))
        assertNull(DebitMail.pick(sender, "別の件名\n$body", null))
        assertNull(DebitMail.pick(sender, subject, null))
    }

    @Test
    fun デビットの利用のメールを登録する() {
        store.add(DebitMail.PACKAGE, "smbc-debit@smbc-card.com", "◇利用日 ：2027/02/10 09:10:11 ◇利用先 ：メール商店 ◇利用金額：731円", now())
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            waitUntil("処理済みにならない") { store.pendingJson() == "[]" }
            waitUntil("画面に反映されない") { pageText(scenario).contains("メール商店") }
        }
    }

    private fun now() = System.currentTimeMillis()

    private fun pageText(scenario: ActivityScenario<MainActivity>): String {
        var text = ""
        val latch = CountDownLatch(1)
        scenario.onActivity { a ->
            a.webView.evaluateJavascript("document.body ? document.body.innerText : ''") {
                text = it.orEmpty()
                latch.countDown()
            }
        }
        latch.await(10, TimeUnit.SECONDS)
        return text
    }

    private fun shell(command: String): String =
        android.os.ParcelFileDescriptor.AutoCloseInputStream(instrumentation.uiAutomation.executeShellCommand(command))
            .use { it.readBytes().decodeToString() }

    private fun waitUntil(message: String, condition: () -> Boolean) {
        val deadline = now() + 30_000
        while (now() < deadline) {
            if (condition()) return
            Thread.sleep(500)
        }
        throw AssertionError(message)
    }

    private companion object {
        const val PAYPAY = "jp.ne.paypay.android.app"
        const val OSAIFU = "com.felicanetworks.mfm.main"
    }
}
