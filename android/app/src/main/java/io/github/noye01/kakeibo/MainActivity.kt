package io.github.noye01.kakeibo

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.MediaStore
import android.view.WindowInsets
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.Toast
import android.window.OnBackInvokedDispatcher

/** 同梱した画面を表示する */
class MainActivity : Activity(), NativeBridge.Host {
    lateinit var webView: AppWebView
        private set

    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var pendingSave: String? = null
    private var pendingPhoto: Uri? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // 撮影の途中でアプリが終わると、画像が残っていることがある
        PhotoFile.discard(this)
        webView = AppWebView(this, this).apply {
            setBackgroundColor(getColor(R.color.background))
            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(
                    view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams
                ): Boolean {
                    fileCallback?.onReceiveValue(null)
                    fileCallback = callback
                    if (params.isCaptureEnabled) return takePhoto()
                    // 保存元のアプリによって JSON の MIME タイプが異なるため、種類では絞り込まない
                    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(if (params.acceptTypes.contentEquals(arrayOf("image/*"))) "image/*" else "*/*")
                    return launch(intent, REQUEST_OPEN) { fileCallback = null }
                }
            }
        }
        // targetSdk 35 以降は画面全体に描画されるため、システムバーとキーボードの分だけ内側に寄せる
        val root = FrameLayout(this).apply { addView(webView) }
        root.setOnApplyWindowInsetsListener { v, insets ->
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                val i = insets.getInsets(
                    WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime()
                )
                v.setPadding(i.left, i.top, i.right, i.bottom)
                WindowInsets.CONSUMED
            } else {
                v.onApplyWindowInsets(insets)
            }
        }
        setContentView(root)
        receivePairingLink(intent)
        // 画面の作り直しや、履歴から開いたときは、前に受け取った画像をもう一度読まない
        if (savedInstanceState == null && intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0) receiveImage(intent)
        webView.open()
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, ::goBack)
        }
    }

    /** Android 12 以前の「戻る」。13 以降は onCreate で登録した処理が呼ばれる */
    @SuppressLint("GestureBackNavigation")
    @Deprecated("Deprecated in Java")
    override fun onBackPressed() = goBack()

    /** 開いているシートや画面を閉じる。ホームでは、アプリを終了せずに背面へ移す */
    private fun goBack() = webView.evaluateJavascript("!!(window.kakeiboBack && window.kakeiboBack())") { closed ->
        if (closed != "true") moveTaskToBack(true)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        receivePairingLink(intent)
        webView.dispatch("kakeibo:pair")
        if (receiveImage(intent)) webView.dispatch("kakeibo:share")
    }

    private fun receivePairingLink(intent: Intent) {
        HomeServer.pairingLink(intent.data)?.let(NativeBridge::offerPairingLink)
    }

    /** 「共有」で渡された画像の場所を控える。中身は画面側が takeSharedImage で読む */
    private fun receiveImage(intent: Intent): Boolean {
        if (intent.action != Intent.ACTION_SEND) return false
        @Suppress("DEPRECATION")
        val uri = intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM) ?: return false
        // このアプリの中のファイルを読ませる指定は受け取らない
        if (uri.scheme != "content" || uri.authority.orEmpty().substringAfterLast('@').startsWith(packageName)) return false
        NativeBridge.offerImage(uri)
        return true
    }

    override fun onStart() {
        super.onStart()
        PaymentNoticeService.onStored = { runOnUiThread(::notifyPage) }
        notifyPage()
    }

    override fun onStop() {
        PaymentNoticeService.onStored = null
        super.onStop()
    }

    override fun onDestroy() {
        webView.destroy()
        super.onDestroy()
    }

    private fun notifyPage() = webView.dispatch("kakeibo:notice")

    override fun openSettings(intent: Intent) = startActivity(intent)

    override fun saveFile(name: String, mimeType: String, content: String) {
        pendingSave = content
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(mimeType)
            .putExtra(Intent.EXTRA_TITLE, name)
        launch(intent, REQUEST_SAVE) { pendingSave = null }
    }

    /** カメラで撮った画像を、ほかのアプリから見えないアプリ内の一時ファイルで受け取る。写真アプリには残さない */
    private fun takePhoto(): Boolean {
        val uri = PhotoFile.create(this)
        pendingPhoto = uri
        val intent = Intent(MediaStore.ACTION_IMAGE_CAPTURE)
            .putExtra(MediaStore.EXTRA_OUTPUT, uri)
            .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        return launch(intent, REQUEST_PHOTO) {
            fileCallback = null
            PhotoFile.discard(this)
        }
    }

    private inline fun launch(intent: Intent, request: Int, onFailure: () -> Unit): Boolean =
        try {
            @Suppress("DEPRECATION")
            startActivityForResult(intent, request)
            true
        } catch (_: ActivityNotFoundException) {
            onFailure()
            toast(if (request == REQUEST_PHOTO) "カメラのアプリが見つかりません" else "ファイルを選ぶアプリが見つかりません")
            false
        }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        val uri = data?.data?.takeIf { resultCode == RESULT_OK }
        when (requestCode) {
            REQUEST_OPEN -> {
                fileCallback?.onReceiveValue(uri?.let { arrayOf(it) })
                fileCallback = null
            }
            REQUEST_PHOTO -> {
                val photo = pendingPhoto?.takeIf { resultCode == RESULT_OK }
                pendingPhoto = null
                // 画像は、画面が読み込んだ後に discardPhoto で消す
                if (photo == null) PhotoFile.discard(this)
                fileCallback?.onReceiveValue(photo?.let { arrayOf(it) })
                fileCallback = null
            }
            REQUEST_SAVE -> {
                val content = pendingSave
                pendingSave = null
                if (uri == null) return
                val saved = content != null && runCatching {
                    contentResolver.openOutputStream(uri, "wt")!!.use { it.write(content.toByteArray()) }
                }.isSuccess
                toast(if (saved) "保存しました" else "保存できませんでした。もう一度書き出してください")
            }
        }
    }

    private fun toast(message: String) = Toast.makeText(this, message, Toast.LENGTH_LONG).show()

    private companion object {
        const val REQUEST_OPEN = 1
        const val REQUEST_SAVE = 2
        const val REQUEST_PHOTO = 3
    }
}
