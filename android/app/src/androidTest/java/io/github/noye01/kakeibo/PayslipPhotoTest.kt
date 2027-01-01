package io.github.noye01.kakeibo

import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** 給与明細の画像を、APK に入れた部品だけで読む。画像は画面の中で作った架空のもの */
@RunWith(AndroidJUnit4::class)
class PayslipPhotoTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext

    @Test
    fun 撮影の保存先に書き込めて消すと残らない() {
        val uri = PhotoFile.create(context)
        context.contentResolver.openOutputStream(uri)!!.use { it.write(byteArrayOf(1, 2, 3)) }
        assertEquals(3, context.contentResolver.openInputStream(uri)!!.use { it.readBytes().size })
        PhotoFile.discard(context)
        assertTrue(!File(context.cacheDir, "photo").exists())
    }

    @Test
    fun 通信せずに画像の文字を読む() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            waitFor(scenario, "document.querySelector('.nav') !== null")
            click(scenario, "お金")
            click(scenario, "給与明細")
            click(scenario, "明細を入れる")
            waitFor(scenario, "document.querySelectorAll('input[type=file]').length >= 2")
            run(scenario, DRAW)
            waitFor(scenario, "document.querySelector('.photo button') !== null")
            click(scenario, "この範囲を読む")
            waitFor(scenario, "document.body.innerText.includes('件を入れました')", 120)
            waitFor(scenario, "document.querySelector('[aria-label^=\"総支給額\"]').value === '261,000'")
        }
    }

    /** 見えているボタンのうち、text を含むものを押す */
    private fun click(scenario: ActivityScenario<MainActivity>, text: String) = waitFor(
        scenario,
        "(() => { const b = [...document.querySelectorAll('button')].find((b) => b.offsetParent && !b.disabled && b.innerText.includes('$text')); b?.click(); return !!b })()",
    )

    private fun waitFor(scenario: ActivityScenario<MainActivity>, condition: String, seconds: Int = 30) {
        val deadline = System.currentTimeMillis() + seconds * 1000
        while (System.currentTimeMillis() < deadline) {
            if (run(scenario, condition) == "true") return
            Thread.sleep(300)
        }
        throw AssertionError("$condition にならない: ${run(scenario, "document.body.innerText")}")
    }

    private fun run(scenario: ActivityScenario<MainActivity>, script: String): String {
        var result = ""
        val latch = CountDownLatch(1)
        scenario.onActivity { a ->
            a.webView.evaluateJavascript(script) {
                result = it.orEmpty()
                latch.countDown()
            }
        }
        latch.await(20, TimeUnit.SECONDS)
        return result
    }

    private companion object {
        const val DRAW = """(() => {
            const c = document.createElement('canvas'); c.width = 1200; c.height = 600
            const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 1200, 600); x.fillStyle = '#111'; x.font = '36px sans-serif'
            ;[['基本給', '250,000'], ['通勤手当', '11,000'], ['総支給額', '261,000']].forEach(([n, v], i) => { x.fillText(n, 80, 120 + i * 120); x.fillText(v, 500, 120 + i * 120) })
            c.toBlob((b) => {
              const t = new DataTransfer(); t.items.add(new File([b], 'slip.png', { type: 'image/png' }))
              const input = [...document.querySelectorAll('input[type=file]')].filter((i) => i.accept === 'image/*').at(-1)
              input.files = t.files; input.dispatchEvent(new Event('change', { bubbles: true }))
            })
        })()"""
    }
}
