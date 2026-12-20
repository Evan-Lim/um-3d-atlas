package my.edu.um.atlas3d

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import java.io.File
import java.io.FileOutputStream

object AtlasStorageHelper {

    private fun sanitizeFilename(raw: String, fallbackExt: String): String {
        val cleaned = raw
            .trim()
            .replace(Regex("[^a-zA-Z0-9._\\-]"), "-")
            .replace(Regex("-{2,}"), "-")
            .trim('-')
            .take(80)
        val base = cleaned.ifEmpty { "um-3d-atlas-export.$fallbackExt" }
        return if (base.endsWith(".$fallbackExt", ignoreCase = true)) base else "$base.$fallbackExt"
    }

    fun savePngAndGetShareUri(context: Context, rawFilename: String, base64Png: String): Uri? {
        val filename = sanitizeFilename(rawFilename, "png")
        val bytes = try {
            Base64.decode(base64Png, Base64.DEFAULT)
        } catch (_: IllegalArgumentException) {
            return null
        }
        if (bytes.isEmpty()) return null

        return saveBytesToStorage(
            context = context,
            filename = filename,
            mimeType = "image/png",
            bytes = bytes,
            isImage = true
        )
    }

    fun saveTextAndGetShareUri(context: Context, rawFilename: String, content: String): Uri? {
        val filename = sanitizeFilename(rawFilename, "txt")
        val bytes = content.toByteArray(Charsets.UTF_8)

        return saveBytesToStorage(
            context = context,
            filename = filename,
            mimeType = "text/plain",
            bytes = bytes,
            isImage = false
        )
    }

    private fun saveBytesToStorage(
        context: Context,
        filename: String,
        mimeType: String,
        bytes: ByteArray,
        isImage: Boolean
    ): Uri? {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val resolver = context.contentResolver
                val collection = if (isImage) {
                    MediaStore.Images.Media.EXTERNAL_CONTENT_URI
                } else {
                    MediaStore.Downloads.EXTERNAL_CONTENT_URI
                }
                val relativePath = if (isImage) {
                    "${Environment.DIRECTORY_PICTURES}/UM 3D Atlas"
                } else {
                    "${Environment.DIRECTORY_DOWNLOADS}/UM 3D Atlas"
                }
                val values = ContentValues().apply {
                    put(MediaStore.MediaColumns.DISPLAY_NAME, filename)
                    put(MediaStore.MediaColumns.MIME_TYPE, mimeType)
                    put(MediaStore.MediaColumns.RELATIVE_PATH, relativePath)
                    put(MediaStore.MediaColumns.IS_PENDING, 1)
                }
                val uri = resolver.insert(collection, values) ?: return null
                resolver.openOutputStream(uri)?.use { out ->
                    out.write(bytes)
                    out.flush()
                }
                values.clear()
                values.put(MediaStore.MediaColumns.IS_PENDING, 0)
                resolver.update(uri, values, null, null)
                uri
            } else {
                val baseDir = context.getExternalFilesDir(
                    if (isImage) Environment.DIRECTORY_PICTURES else Environment.DIRECTORY_DOWNLOADS
                ) ?: context.filesDir
                val targetDir = File(baseDir, "UM 3D Atlas").apply { mkdirs() }
                val file = File(targetDir, filename)
                FileOutputStream(file).use { it.write(bytes) }
                MediaScannerConnection.scanFile(
                    context,
                    arrayOf(file.absolutePath),
                    arrayOf(mimeType),
                    null
                )
                Uri.fromFile(file)
            }
        } catch (_: Exception) {
            null
        }
    }

    fun launchShareUriIntent(context: Context, uri: Uri, mimeType: String, chooserTitle: String) {
        if (uri.scheme == "file") return
        try {
            val shareIntent = Intent(Intent.ACTION_SEND).apply {
                type = mimeType
                putExtra(Intent.EXTRA_STREAM, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            val chooser = Intent.createChooser(shareIntent, chooserTitle).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(chooser)
        } catch (_: Exception) {
            // Ignore if no share target is available
        }
    }
}
