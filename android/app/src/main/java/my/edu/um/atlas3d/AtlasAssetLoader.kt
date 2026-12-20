package my.edu.um.atlas3d

import android.content.Context
import android.net.Uri
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.IOException

/**
 * Serves bundled UM 3D Atlas production files and campus datasets from APK assets
 * over https://localhost/ so MapLibre WebGL, Geolocation, Clipboard, and Firebase
 * Auth all run inside a secure origin with zero network latency.
 */
class AtlasAssetLoader(private val context: Context) {

    fun intercept(uri: Uri): WebResourceResponse? {
        val rawPath = uri.path ?: "/"
        val normalized = rawPath.trimStart('/').ifEmpty { "index.html" }

        // Prevent path traversal outside assets/
        if (normalized.contains("..") || normalized.contains('\\')) {
            return notFoundResponse()
        }

        return try {
            val stream = context.assets.open(normalized)
            val mime = guessMimeType(normalized)
            val encoding = if (isTextMime(mime)) "UTF-8" else null
            val headers = mutableMapOf(
                "Access-Control-Allow-Origin" to "https://localhost",
                "Cache-Control" to "no-cache"
            )
            WebResourceResponse(mime, encoding, 200, "OK", headers, stream)
        } catch (_: IOException) {
            notFoundResponse()
        }
    }

    private fun notFoundResponse(): WebResourceResponse {
        return WebResourceResponse(
            "text/plain",
            "UTF-8",
            404,
            "Not Found",
            mapOf("Cache-Control" to "no-store"),
            ByteArrayInputStream("Not Found".toByteArray(Charsets.UTF_8))
        )
    }

    private fun guessMimeType(path: String): String {
        val lower = path.lowercase()
        return when {
            lower.endsWith(".html") || lower.endsWith(".htm") -> "text/html"
            lower.endsWith(".js") || lower.endsWith(".mjs") -> "application/javascript"
            lower.endsWith(".css") -> "text/css"
            lower.endsWith(".json") || lower.endsWith(".geojson") -> "application/json"
            lower.endsWith(".svg") -> "image/svg+xml"
            lower.endsWith(".png") -> "image/png"
            lower.endsWith(".jpg") || lower.endsWith(".jpeg") -> "image/jpeg"
            lower.endsWith(".webp") -> "image/webp"
            lower.endsWith(".woff2") -> "font/woff2"
            lower.endsWith(".woff") -> "font/woff"
            lower.endsWith(".wasm") -> "application/wasm"
            lower.endsWith(".txt") -> "text/plain"
            else -> "application/octet-stream"
        }
    }

    private fun isTextMime(mime: String): Boolean {
        return mime.startsWith("text/") ||
            mime == "application/javascript" ||
            mime == "application/json" ||
            mime == "image/svg+xml"
    }
}
