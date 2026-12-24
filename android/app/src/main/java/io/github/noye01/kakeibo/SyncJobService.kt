package io.github.noye01.kakeibo

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.os.Handler
import android.os.Looper
import java.util.concurrent.Executors

/**
 * 従量制でないネットワーク (自宅の Wi-Fi など) に接続している間、1 時間ごとに同期する。
 * データは WebView の IndexedDB にあるため、画面を表示せずに同じページを読み込んで処理させる。
 */
class SyncJobService : JobService() {
    private val handler = Handler(Looper.getMainLooper())
    private var webView: AppWebView? = null

    override fun onStartJob(params: JobParameters): Boolean {
        val server = HomeServer(this)
        if (!server.isPaired) return false
        probe.execute {
            val reachable = server.isReachable()
            handler.post { if (reachable) sync(params) else jobFinished(params, false) }
        }
        return true
    }

    private fun sync(params: JobParameters) {
        val finish = {
            if (webView != null) {
                release()
                jobFinished(params, false)
            }
        }
        webView = AppWebView(this, object : NativeBridge.Host {
            override fun onBackgroundDone() = finish()
        }).apply { open("#background") }
        handler.postDelayed(finish, TIME_LIMIT_MS)
    }

    private fun release() {
        handler.removeCallbacksAndMessages(null)
        webView?.destroy()
        webView = null
    }

    override fun onStopJob(params: JobParameters): Boolean {
        release()
        return false // 次の周期で同期する
    }

    companion object {
        private const val JOB_ID = 1
        private const val PERIOD_MS = 60 * 60 * 1000L
        private const val TIME_LIMIT_MS = 60_000L
        private val probe = Executors.newSingleThreadExecutor()

        fun schedule(context: Context) {
            val job = JobInfo.Builder(JOB_ID, ComponentName(context, SyncJobService::class.java))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_UNMETERED)
                .setPeriodic(PERIOD_MS)
                .setPersisted(true)
                .build()
            context.getSystemService(JobScheduler::class.java).schedule(job)
        }
    }
}
