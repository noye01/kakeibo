package io.github.noye01.kakeibo

import android.content.Context
import android.net.Uri
import androidx.core.content.FileProvider
import java.io.File

/** 給与明細を撮った画像。アプリ内の一時領域に 1 枚だけ置き、読み込んだら消す */
object PhotoFile {
    private fun dir(context: Context) = File(context.cacheDir, "photo")

    /** カメラのアプリに渡す、空の保存先 */
    fun create(context: Context): Uri {
        discard(context)
        val file = File(dir(context).apply { mkdirs() }, "payslip.jpg")
        return FileProvider.getUriForFile(context, "${context.packageName}.photo", file)
    }

    fun discard(context: Context) {
        dir(context).deleteRecursively()
    }
}
