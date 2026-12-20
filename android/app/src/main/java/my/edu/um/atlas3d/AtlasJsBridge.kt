package my.edu.um.atlas3d

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.webkit.JavascriptInterface
import android.widget.Toast

class AtlasJsBridge(
    private val activity: MainActivity,
    private val onThemeChanged: (Boolean) -> Unit,
    private val onAppReady: () -> Unit,
) {

    @JavascriptInterface
    fun getPlatform(): String = "android-kotlin"

    @JavascriptInterface
    fun setTheme(isDark: Boolean) {
        activity.runOnUiThread {
            onThemeChanged(isDark)
        }
    }

    @JavascriptInterface
    fun notifyReady() {
        activity.runOnUiThread {
            onAppReady()
        }
    }

    @JavascriptInterface
    fun savePng(filename: String, base64Png: String): Boolean {
        val uri = AtlasStorageHelper.savePngAndGetShareUri(activity, filename, base64Png)
        activity.runOnUiThread {
            if (uri != null) {
                Toast.makeText(activity, R.string.export_png_saved, Toast.LENGTH_SHORT).show()
                AtlasStorageHelper.launchShareUriIntent(
                    context = activity,
                    uri = uri,
                    mimeType = "image/png",
                    chooserTitle = "Share UM 3D Atlas Route Image"
                )
            } else {
                Toast.makeText(activity, R.string.export_failed, Toast.LENGTH_SHORT).show()
            }
        }
        return uri != null
    }

    @JavascriptInterface
    fun saveTextFile(filename: String, content: String): Boolean {
        val uri = AtlasStorageHelper.saveTextAndGetShareUri(activity, filename, content)
        activity.runOnUiThread {
            if (uri != null) {
                Toast.makeText(activity, R.string.export_txt_saved, Toast.LENGTH_SHORT).show()
                AtlasStorageHelper.launchShareUriIntent(
                    context = activity,
                    uri = uri,
                    mimeType = "text/plain",
                    chooserTitle = "Share Route Turn-by-Turn Steps"
                )
            } else {
                Toast.makeText(activity, R.string.export_failed, Toast.LENGTH_SHORT).show()
            }
        }
        return uri != null
    }

    @JavascriptInterface
    fun shareText(title: String, text: String): Boolean {
        return try {
            activity.runOnUiThread {
                val sendIntent = Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_SUBJECT, title)
                    putExtra(Intent.EXTRA_TEXT, text)
                }
                activity.startActivity(Intent.createChooser(sendIntent, title))
            }
            true
        } catch (_: Exception) {
            false
        }
    }

    @JavascriptInterface
    fun copyToClipboard(label: String, text: String): Boolean {
        return try {
            activity.runOnUiThread {
                val cm = activity.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                cm?.setPrimaryClip(ClipData.newPlainText(label, text))
            }
            true
        } catch (_: Exception) {
            false
        }
    }

    @JavascriptInterface
    fun openExternalUrl(url: String): Boolean {
        if (!url.startsWith("https://") && !url.startsWith("http://") && !url.startsWith("geo:")) {
            return false
        }
        return try {
            activity.runOnUiThread {
                val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
                activity.startActivity(intent)
            }
            true
        } catch (_: Exception) {
            false
        }
    }
}
