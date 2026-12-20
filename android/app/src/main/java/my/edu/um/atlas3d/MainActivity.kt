package my.edu.um.atlas3d

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.Dialog
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Message
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher

class MainActivity : Activity() {

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private lateinit var assetLoader: AtlasAssetLoader

    private var lastBackPressedMs = 0L
    private var pendingGeoOrigin: String? = null
    private var pendingGeoCallback: GeolocationPermissions.Callback? = null
    private var pendingFileCallback: ValueCallback<Array<Uri>>? = null
    private var activePopupDialog: Dialog? = null
    private var activePopupWebView: WebView? = null
    private var backInvokedCallback: OnBackInvokedCallback? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val initialDark = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES

        rootContainer = FrameLayout(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(if (initialDark) Color.parseColor("#202124") else Color.WHITE)
            fitsSystemWindows = true
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.setDecorFitsSystemWindows(false)
            rootContainer.setOnApplyWindowInsetsListener { view, insets ->
                val bars = insets.getInsets(
                    WindowInsets.Type.systemBars() or WindowInsets.Type.ime()
                )
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                WindowInsets.CONSUMED
            }
        }

        assetLoader = AtlasAssetLoader(this)
        webView = createConfiguredWebView()
        rootContainer.addView(
            webView,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        )

        setContentView(rootContainer)
        applySystemBarTheme(initialDark)
        registerPredictiveBack()

        val initialUrl = buildEntryUrl(intent)
        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState)
        } else {
            webView.loadUrl(initialUrl)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val deepQuery = intent.data?.encodedQuery
        if (!deepQuery.isNullOrBlank()) {
            webView.loadUrl("https://$APP_DOMAIN/index.html?$deepQuery")
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    override fun onResume() {
        super.onResume()
        webView.onResume()
        activePopupWebView?.onResume()
    }

    override fun onPause() {
        activePopupWebView?.onPause()
        webView.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            backInvokedCallback?.let { onBackInvokedDispatcher.unregisterOnBackInvokedCallback(it) }
        }
        dismissPopupDialog()
        webView.removeJavascriptInterface("UmAtlasAndroid")
        webView.destroy()
        super.onDestroy()
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_LOCATION) {
            val granted = grantResults.any { it == PackageManager.PERMISSION_GRANTED }
            val origin = pendingGeoOrigin
            val callback = pendingGeoCallback
            pendingGeoOrigin = null
            pendingGeoCallback = null
            if (origin != null && callback != null) {
                callback.invoke(origin, granted, false)
            }
        }
    }

    @Deprecated("Uses standard Activity file chooser callback for pure SDK compatibility")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQ_FILE_CHOOSER) {
            val callback = pendingFileCallback
            pendingFileCallback = null
            if (callback == null) return
            val uris = if (resultCode == RESULT_OK) {
                WebChromeClient.FileChooserParams.parseResult(resultCode, data)
                    ?: data?.data?.let { arrayOf(it) }
            } else {
                null
            }
            callback.onReceiveValue(uris)
        }
    }

    @Deprecated("Handled alongside Android 13+ OnBackInvokedDispatcher")
    override fun onBackPressed() {
        handleBackNavigation()
    }

    private fun registerPredictiveBack() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val callback = OnBackInvokedCallback { handleBackNavigation() }
            backInvokedCallback = callback
            onBackInvokedDispatcher.registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                callback
            )
        }
    }

    private fun handleBackNavigation() {
        if (activePopupDialog?.isShowing == true) {
            val popup = activePopupWebView
            if (popup != null && popup.canGoBack()) {
                popup.goBack()
            } else {
                dismissPopupDialog()
            }
            return
        }

        webView.evaluateJavascript(
            "(function(){ return window.__umAtlasHandleBack ? Boolean(window.__umAtlasHandleBack()) : false; })()"
        ) { rawResult ->
            if (rawResult == "true") {
                return@evaluateJavascript
            }
            if (webView.canGoBack()) {
                webView.goBack()
                return@evaluateJavascript
            }
            val now = System.currentTimeMillis()
            if (now - lastBackPressedMs < 2000L) {
                finish()
            } else {
                lastBackPressedMs = now
                Toast.makeText(
                    this@MainActivity,
                    R.string.back_exit_hint,
                    Toast.LENGTH_SHORT
                ).show()
            }
        }
    }

    private fun buildEntryUrl(intent: Intent?): String {
        val query = intent?.data?.encodedQuery
        return if (!query.isNullOrBlank()) {
            "https://$APP_DOMAIN/index.html?$query"
        } else {
            "https://$APP_DOMAIN/index.html"
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createConfiguredWebView(): WebView {
        return WebView(this).apply {
            setLayerType(View.LAYER_TYPE_HARDWARE, null)
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_NEVER

            val cookieManager = CookieManager.getInstance()
            cookieManager.setAcceptCookie(true)
            cookieManager.setAcceptThirdPartyCookies(this, true)

            configureCommonWebSettings(settings)

            addJavascriptInterface(
                AtlasJsBridge(
                    activity = this@MainActivity,
                    onThemeChanged = { isDark -> applySystemBarTheme(isDark) },
                    onAppReady = { /* Map hydrated cleanly */ }
                ),
                "UmAtlasAndroid"
            )

            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest
                ): WebResourceResponse? {
                    if (request.url.host.equals(APP_DOMAIN, ignoreCase = true)) {
                        return assetLoader.intercept(request.url)
                    }
                    return super.shouldInterceptRequest(view, request)
                }

                override fun shouldOverrideUrlLoading(
                    view: WebView,
                    request: WebResourceRequest
                ): Boolean {
                    return handleNavigationUri(request.url)
                }
            }

            webChromeClient = object : WebChromeClient() {
                override fun onGeolocationPermissionsShowPrompt(
                    origin: String,
                    callback: GeolocationPermissions.Callback
                ) {
                    val hasFine = checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) ==
                        PackageManager.PERMISSION_GRANTED
                    val hasCoarse = checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) ==
                        PackageManager.PERMISSION_GRANTED

                    if (hasFine || hasCoarse) {
                        callback.invoke(origin, true, false)
                    } else {
                        pendingGeoOrigin = origin
                        pendingGeoCallback = callback
                        requestPermissions(
                            arrayOf(
                                Manifest.permission.ACCESS_FINE_LOCATION,
                                Manifest.permission.ACCESS_COARSE_LOCATION
                            ),
                            REQ_LOCATION
                        )
                    }
                }

                override fun onShowFileChooser(
                    webView: WebView?,
                    filePathCallback: ValueCallback<Array<Uri>>?,
                    fileChooserParams: FileChooserParams?
                ): Boolean {
                    pendingFileCallback?.onReceiveValue(null)
                    pendingFileCallback = filePathCallback
                    return try {
                        val chooserIntent = fileChooserParams?.createIntent()
                            ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                                addCategory(Intent.CATEGORY_OPENABLE)
                                type = "*/*"
                            }
                        @Suppress("DEPRECATION")
                        startActivityForResult(chooserIntent, REQ_FILE_CHOOSER)
                        true
                    } catch (_: Exception) {
                        pendingFileCallback = null
                        false
                    }
                }

                override fun onCreateWindow(
                    view: WebView?,
                    isDialog: Boolean,
                    isUserGesture: Boolean,
                    resultMsg: Message?
                ): Boolean {
                    val transport = resultMsg?.obj as? WebView.WebViewTransport ?: return false
                    val popup = createAuthPopupWebView()
                    transport.webView = popup
                    resultMsg.sendToTarget()
                    return true
                }
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureCommonWebSettings(settings: WebSettings) {
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.setGeolocationEnabled(true)
        settings.allowFileAccess = false
        settings.allowContentAccess = true
        settings.mediaPlaybackRequiresUserGesture = false
        settings.javaScriptCanOpenWindowsAutomatically = true
        settings.setSupportMultipleWindows(true)
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        settings.cacheMode = WebSettings.LOAD_DEFAULT
        val cleanedUa = settings.userAgentString
            .replace("; wv)", ")")
            .replace("Version/4.0 ", "")
        settings.userAgentString = cleanedUa
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createAuthPopupWebView(): WebView {
        dismissPopupDialog()

        val popup = WebView(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            configureCommonWebSettings(settings)
            val cm = CookieManager.getInstance()
            cm.setAcceptCookie(true)
            cm.setAcceptThirdPartyCookies(this, true)

            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest
                ): WebResourceResponse? {
                    if (request.url.host.equals(APP_DOMAIN, ignoreCase = true)) {
                        return assetLoader.intercept(request.url)
                    }
                    return super.shouldInterceptRequest(view, request)
                }

                override fun shouldOverrideUrlLoading(
                    view: WebView,
                    request: WebResourceRequest
                ): Boolean {
                    val uri = request.url
                    if (isExternalMapsOrScheme(uri)) {
                        openExternalUri(uri)
                        dismissPopupDialog()
                        return true
                    }
                    return false
                }
            }

            webChromeClient = object : WebChromeClient() {
                override fun onCloseWindow(window: WebView?) {
                    dismissPopupDialog()
                }
            }
        }

        val dialog = Dialog(this, android.R.style.Theme_Material_Light_NoActionBar).apply {
            requestWindowFeature(Window.FEATURE_NO_TITLE)
            setContentView(popup)
            setOnDismissListener {
                activePopupWebView?.destroy()
                activePopupWebView = null
                activePopupDialog = null
            }
            window?.setLayout(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        activePopupWebView = popup
        activePopupDialog = dialog
        dialog.show()
        return popup
    }

    private fun dismissPopupDialog() {
        activePopupDialog?.dismiss()
        activePopupDialog = null
        activePopupWebView?.destroy()
        activePopupWebView = null
    }

    private fun isExternalMapsOrScheme(uri: Uri): Boolean {
        val scheme = uri.scheme?.lowercase() ?: return false
        if (scheme == "tel" || scheme == "mailto" || scheme == "geo" || scheme == "intent") {
            return true
        }
        val host = uri.host?.lowercase() ?: return false
        val path = uri.path?.lowercase() ?: ""
        return host == "maps.google.com" ||
            host == "maps.app.goo.gl" ||
            (host.endsWith("google.com") && path.startsWith("/maps"))
    }

    private fun isInternalOrAuthHost(host: String): Boolean {
        val h = host.lowercase()
        return h == APP_DOMAIN ||
            h.endsWith(".firebaseapp.com") ||
            h.endsWith(".googleapis.com") ||
            h == "accounts.google.com"
    }

    private fun handleNavigationUri(uri: Uri): Boolean {
        val scheme = uri.scheme?.lowercase() ?: return false
        if (scheme != "http" && scheme != "https") {
            openExternalUri(uri)
            return true
        }
        val host = uri.host?.lowercase() ?: return false
        if (isInternalOrAuthHost(host)) {
            return false
        }
        openExternalUri(uri)
        return true
    }

    private fun openExternalUri(uri: Uri) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri))
        } catch (_: Exception) {
            // No handler installed
        }
    }

    private fun applySystemBarTheme(isDark: Boolean) {
        val barColor = if (isDark) Color.parseColor("#202124") else Color.WHITE
        rootContainer.setBackgroundColor(barColor)
        @Suppress("DEPRECATION")
        window.statusBarColor = barColor
        @Suppress("DEPRECATION")
        window.navigationBarColor = barColor

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
                WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            val appearance = if (isDark) 0 else mask
            window.insetsController?.setSystemBarsAppearance(appearance, mask)
        } else {
            @Suppress("DEPRECATION")
            var flags = window.decorView.systemUiVisibility
            @Suppress("DEPRECATION")
            flags = if (isDark) {
                flags and View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR.inv()
            } else {
                flags or View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
            }
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = flags
        }
    }

    companion object {
        private const val APP_DOMAIN = "localhost"
        private const val REQ_LOCATION = 4001
        private const val REQ_FILE_CHOOSER = 4002
    }
}
