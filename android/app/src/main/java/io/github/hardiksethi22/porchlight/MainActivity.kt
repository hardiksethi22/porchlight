package io.github.hardiksethi22.porchlight

import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.net.http.SslError
import android.os.Bundle
import android.os.Environment
import android.os.Message
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.webkit.CookieManager
import android.webkit.SslErrorHandler
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader

class MainActivity : AppCompatActivity() {

    private companion object {
        const val PREFS_NAME = "porchlight_prefs"
        const val KEY_SERVER_URL = "server_url"
        const val KEY_LAST_MODE = "last_mode"
        const val KEY_RECENT_SERVERS = "recent_servers"
        const val MODE_LIVE = "live"
        const val MODE_DEMO = "demo"
        const val ACTION_SWITCH_SERVER = "io.github.hardiksethi22.porchlight.SWITCH_SERVER"
        const val ACTION_OFFLINE_DEMO = "io.github.hardiksethi22.porchlight.OFFLINE_DEMO"
    }

    private lateinit var rootContainer: FrameLayout
    private lateinit var webContainer: FrameLayout
    private lateinit var webView: WebView
    private lateinit var progressBar: ProgressBar
    private lateinit var setupContainer: ScrollView
    private lateinit var serverUrlInput: EditText
    private lateinit var setupErrorText: TextView
    private lateinit var recentContainer: LinearLayout
    private lateinit var recentList: LinearLayout
    private lateinit var errorContainer: FrameLayout
    private lateinit var errorUrlText: TextView
    private lateinit var errorMessageText: TextView

    private lateinit var assetLoader: WebViewAssetLoader
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var activeOriginUrl: String? = null
    private var activeMode: String = MODE_LIVE
    private var lastFailedUrl: String? = null
    private var webViewInitialized = false

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { result ->
        val callback = filePathCallback ?: return@registerForActivityResult
        filePathCallback = null
        val uris = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
        callback.onReceiveValue(uris)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
        )
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        bindViews()
        applyWindowInsets()
        publishDynamicShortcuts()
        assetLoader = WebViewAssetLoader.Builder()
            .setDomain(ServerConfig.DEMO_DOMAIN)
            .addPathHandler("/demo/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        wireControls()
        registerBackNavigation()
        renderRecentServers()

        handleLaunchIntent(intent, allowAutoConnect = true)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleLaunchIntent(intent, allowAutoConnect = false)
    }

    override fun onPause() {
        super.onPause()
        if (webViewInitialized) {
            CookieManager.getInstance().flush()
            webView.onPause()
        }
    }

    override fun onResume() {
        super.onResume()
        if (webViewInitialized) {
            webView.onResume()
            syncSystemBarAppearanceFromWeb()
        }
    }

    override fun onDestroy() {
        filePathCallback?.onReceiveValue(null)
        filePathCallback = null
        if (webViewInitialized) {
            webView.stopLoading()
            webContainer.removeView(webView)
            webView.destroy()
            webViewInitialized = false
        }
        super.onDestroy()
    }

    private fun bindViews() {
        rootContainer = findViewById(R.id.rootContainer)
        webContainer = findViewById(R.id.webContainer)
        webView = findViewById(R.id.webView)
        progressBar = findViewById(R.id.progressBar)
        setupContainer = findViewById(R.id.setupContainer)
        serverUrlInput = findViewById(R.id.serverUrlInput)
        setupErrorText = findViewById(R.id.setupErrorText)
        recentContainer = findViewById(R.id.recentContainer)
        recentList = findViewById(R.id.recentList)
        errorContainer = findViewById(R.id.errorContainer)
        errorUrlText = findViewById(R.id.errorUrlText)
        errorMessageText = findViewById(R.id.errorMessageText)
    }

    private fun applyWindowInsets() {
        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, windowInsets ->
            val insets = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() or
                    WindowInsetsCompat.Type.displayCutout() or
                    WindowInsetsCompat.Type.ime(),
            )
            view.setPadding(insets.left, insets.top, insets.right, insets.bottom)
            // Consume insets so WebView does not apply env(safe-area-inset-*) a second time.
            WindowInsetsCompat.CONSUMED
        }
    }

    private fun syncSystemBarAppearanceFromWeb() {
        if (!webViewInitialized || webContainer.visibility != View.VISIBLE) return
        val script = "(function(){try{var cs=getComputedStyle(document.documentElement);return JSON.stringify({bg:(cs.getPropertyValue('--bg-canvas')||'').trim(),light:document.documentElement.getAttribute('data-theme')==='white'});}catch(e){return '';}})()"
        webView.evaluateJavascript(script) { raw ->
            if (raw.isNullOrBlank() || raw == "null") return@evaluateJavascript
            try {
                // evaluateJavascript returns a JSON-encoded string literal.
                val unquoted = org.json.JSONTokener(raw).nextValue() as? String ?: return@evaluateJavascript
                if (unquoted.isBlank()) return@evaluateJavascript
                val obj = org.json.JSONObject(unquoted)
                val bg = obj.optString("bg", "")
                val isLight = obj.optBoolean("light", false)
                if (Regex("^#[0-9a-fA-F]{6}$").matches(bg)) {
                    val color = Color.parseColor(bg)
                    rootContainer.setBackgroundColor(color)
                    webView.setBackgroundColor(color)
                }
                val controller = WindowInsetsControllerCompat(window, window.decorView)
                controller.isAppearanceLightStatusBars = isLight
                controller.isAppearanceLightNavigationBars = isLight
            } catch (_: Exception) {
                // Ignore malformed results from error pages or transient states.
            }
        }
    }

    private fun publishDynamicShortcuts() {
        val switchIntent = Intent(this, MainActivity::class.java).apply {
            action = ACTION_SWITCH_SERVER
        }
        val demoIntent = Intent(this, MainActivity::class.java).apply {
            action = ACTION_OFFLINE_DEMO
        }
        val icon = IconCompat.createWithResource(this, R.drawable.ic_porchlight_mark)
        val switchShortcut = ShortcutInfoCompat.Builder(this, "switch_server")
            .setShortLabel(getString(R.string.shortcut_switch_server))
            .setIcon(icon)
            .setIntent(switchIntent)
            .build()
        val demoShortcut = ShortcutInfoCompat.Builder(this, "offline_demo")
            .setShortLabel(getString(R.string.shortcut_offline_demo))
            .setIcon(icon)
            .setIntent(demoIntent)
            .build()
        ShortcutManagerCompat.setDynamicShortcuts(this, listOf(switchShortcut, demoShortcut))
    }

    private fun wireControls() {
        findViewById<Button>(R.id.connectButton).setOnClickListener { submitServerUrl() }
        findViewById<Button>(R.id.demoButton).setOnClickListener { openOfflineDemo() }
        serverUrlInput.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_GO || actionId == EditorInfo.IME_ACTION_DONE) {
                submitServerUrl()
                true
            } else {
                false
            }
        }
        findViewById<Button>(R.id.retryButton).setOnClickListener {
            val target = lastFailedUrl ?: activeOriginUrl
            if (target != null) {
                if (activeMode == MODE_DEMO) openOfflineDemo() else openLiveServer(target)
            } else {
                showSetupScreen()
            }
        }
        findViewById<Button>(R.id.openBrowserButton).setOnClickListener {
            val target = lastFailedUrl ?: activeOriginUrl
            if (target != null && ServerConfig.isAllowedExternalUrl(target)) {
                openExternalUrl(target)
            } else {
                Toast.makeText(this, R.string.toast_no_browser, Toast.LENGTH_SHORT).show()
            }
        }
        findViewById<Button>(R.id.changeServerButton).setOnClickListener {
            showSetupScreen()
        }
    }

    private fun registerBackNavigation() {
        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    if (errorContainer.visibility == View.VISIBLE) {
                        showSetupScreen()
                        return
                    }
                    if (webContainer.visibility == View.VISIBLE && webViewInitialized) {
                        if (webView.canGoBack()) {
                            webView.goBack()
                            return
                        }
                        showRootBackDialog()
                        return
                    }
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            },
        )
    }

    private fun showRootBackDialog() {
        val options = arrayOf(
            getString(R.string.dialog_switch_server),
            getString(R.string.dialog_reload),
            getString(R.string.dialog_exit),
        )
        AlertDialog.Builder(this)
            .setTitle(R.string.dialog_title)
            .setItems(options) { _, which ->
                when (which) {
                    0 -> showSetupScreen()
                    1 -> webView.reload()
                    2 -> finish()
                }
            }
            .setNegativeButton(R.string.dialog_cancel, null)
            .show()
    }

    private fun handleLaunchIntent(launchIntent: Intent?, allowAutoConnect: Boolean) {
        when (launchIntent?.action) {
            ACTION_SWITCH_SERVER -> {
                showSetupScreen()
                return
            }
            ACTION_OFFLINE_DEMO -> {
                openOfflineDemo()
                return
            }
        }

        if (!allowAutoConnect) return

        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val savedUrl = prefs.getString(KEY_SERVER_URL, null)
        val lastMode = prefs.getString(KEY_LAST_MODE, null)
        when {
            lastMode == MODE_DEMO -> openOfflineDemo()
            !savedUrl.isNullOrBlank() -> openLiveServer(savedUrl)
            else -> showSetupScreen()
        }
    }

    private fun submitServerUrl() {
        val raw = serverUrlInput.text?.toString().orEmpty()
        val result = ServerConfig.normalizeServerUrl(raw)
        result.onSuccess { normalized ->
            setupErrorText.visibility = View.GONE
            hideKeyboard()
            saveServerUrl(normalized)
            openLiveServer(normalized)
        }.onFailure { err ->
            setupErrorText.text = err.message
            setupErrorText.visibility = View.VISIBLE
        }
    }

    private fun saveServerUrl(url: String) {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val updatedRecent = ServerConfig.updateRecentServers(loadRecentServers(), url)
        prefs.edit()
            .putString(KEY_SERVER_URL, url)
            .putString(KEY_LAST_MODE, MODE_LIVE)
            .putString(KEY_RECENT_SERVERS, updatedRecent.joinToString("\n"))
            .apply()
        renderRecentServers()
    }

    private fun loadRecentServers(): List<String> {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val stored = prefs.getString(KEY_RECENT_SERVERS, "").orEmpty()
        return stored.split('\n').map { it.trim() }.filter { it.isNotEmpty() }
    }

    private fun renderRecentServers() {
        val recents = loadRecentServers()
        recentList.removeAllViews()
        if (recents.isEmpty()) {
            recentContainer.visibility = View.GONE
            return
        }
        recentContainer.visibility = View.VISIBLE
        val dp8 = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, 8f, resources.displayMetrics).toInt()
        val dp14 = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, 14f, resources.displayMetrics).toInt()
        val dp44 = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, 44f, resources.displayMetrics).toInt()
        for (url in recents) {
            val row = TextView(this).apply {
                text = url
                textSize = 13f
                setTextColor(ContextCompat.getColor(this@MainActivity, R.color.ink_1))
                typeface = android.graphics.Typeface.MONOSPACE
                gravity = Gravity.CENTER_VERTICAL
                minHeight = dp44
                setPadding(dp14, 0, dp14, 0)
                background = ContextCompat.getDrawable(this@MainActivity, R.drawable.bg_input)
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                ).apply {
                    bottomMargin = dp8
                }
                setOnClickListener {
                    serverUrlInput.setText(url)
                    saveServerUrl(url)
                    openLiveServer(url)
                }
            }
            recentList.addView(row)
        }
    }

    private fun resetNativeChromeColors() {
        val bg = ContextCompat.getColor(this, R.color.bg_canvas)
        rootContainer.setBackgroundColor(bg)
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.isAppearanceLightStatusBars = false
        controller.isAppearanceLightNavigationBars = false
    }

    private fun showSetupScreen() {
        val saved = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getString(KEY_SERVER_URL, null)
        if (!saved.isNullOrBlank() && serverUrlInput.text.isNullOrBlank()) {
            serverUrlInput.setText(saved)
        }
        resetNativeChromeColors()
        setupErrorText.visibility = View.GONE
        errorContainer.visibility = View.GONE
        webContainer.visibility = View.GONE
        setupContainer.visibility = View.VISIBLE
    }

    private fun openOfflineDemo() {
        ensureWebViewInitialized()
        activeMode = MODE_DEMO
        activeOriginUrl = "https://${ServerConfig.DEMO_DOMAIN}"
        lastFailedUrl = null
        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_LAST_MODE, MODE_DEMO)
            .apply()
        setupContainer.visibility = View.GONE
        errorContainer.visibility = View.GONE
        webContainer.visibility = View.VISIBLE
        webView.clearHistory()
        webView.loadUrl(ServerConfig.DEMO_URL)
    }

    private fun openLiveServer(url: String) {
        ensureWebViewInitialized()
        activeMode = MODE_LIVE
        activeOriginUrl = url
        lastFailedUrl = null
        setupContainer.visibility = View.GONE
        errorContainer.visibility = View.GONE
        webContainer.visibility = View.VISIBLE
        webView.loadUrl(url)
    }

    private fun showConnectionError(url: String, message: String) {
        resetNativeChromeColors()
        lastFailedUrl = url
        errorUrlText.text = url
        errorMessageText.text = message
        setupContainer.visibility = View.GONE
        webContainer.visibility = View.GONE
        errorContainer.visibility = View.VISIBLE
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun ensureWebViewInitialized() {
        if (webViewInitialized) return
        webViewInitialized = true

        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(webView, false)

        with(webView.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = false
            allowFileAccess = false
            allowContentAccess = true
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setGeolocationEnabled(false)
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = true
            useWideViewPort = true
            loadWithOverviewMode = false
            builtInZoomControls = false
            displayZoomControls = false
            mediaPlaybackRequiresUserGesture = true
        }

        webView.overScrollMode = View.OVER_SCROLL_NEVER
        webView.isHorizontalScrollBarEnabled = false
        webView.setBackgroundColor(ContextCompat.getColor(this, R.color.bg_canvas))

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest,
            ): WebResourceResponse? {
                return assetLoader.shouldInterceptRequest(request.url)
            }

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest,
            ): Boolean {
                val url = request.url.toString()
                if (activeMode == MODE_DEMO && ServerConfig.isTrustedDemoUrl(url)) {
                    return false
                }
                val origin = activeOriginUrl
                if (activeMode == MODE_LIVE && origin != null && ServerConfig.isSameOrigin(url, origin)) {
                    return false
                }
                if (ServerConfig.isAllowedExternalUrl(url)) {
                    openExternalUrl(url)
                }
                return true
            }

            override fun onPageFinished(view: WebView, url: String) {
                super.onPageFinished(view, url)
                progressBar.visibility = View.GONE
                CookieManager.getInstance().flush()
                syncSystemBarAppearanceFromWeb()
            }

            override fun onReceivedError(
                view: WebView,
                request: WebResourceRequest,
                error: WebResourceError,
            ) {
                super.onReceivedError(view, request, error)
                if (!request.isForMainFrame) return
                val desc = error.description?.toString()?.takeIf { it.isNotBlank() }
                    ?: "Connection error (${error.errorCode}). Check Tailscale or network connectivity."
                showConnectionError(request.url.toString(), desc)
            }

            override fun onReceivedSslError(
                view: WebView,
                handler: SslErrorHandler,
                error: SslError,
            ) {
                // Strict TLS: never bypass certificate errors.
                handler.cancel()
                val failedUrl = error.url ?: activeOriginUrl.orEmpty()
                showConnectionError(
                    failedUrl,
                    "TLS certificate verification failed (code ${error.primaryError}). Use a valid HTTPS certificate (e.g. Tailscale Serve) or HTTP inside your private tailnet.",
                )
            }

            override fun onRenderProcessGone(
                view: WebView,
                detail: android.webkit.RenderProcessGoneDetail,
            ): Boolean {
                val failedUrl = activeOriginUrl.orEmpty()
                webView.stopLoading()
                webContainer.removeView(webView)
                webView.destroy()
                webView = WebView(this@MainActivity).apply {
                    id = R.id.webView
                    layoutParams = FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.MATCH_PARENT,
                        FrameLayout.LayoutParams.MATCH_PARENT,
                    )
                    setBackgroundColor(ContextCompat.getColor(this@MainActivity, R.color.bg_canvas))
                }
                webContainer.addView(webView, 0)
                webViewInitialized = false
                showConnectionError(
                    failedUrl,
                    "The browser view stopped unexpectedly. Tap Retry to reload.",
                )
                return true
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView, newProgress: Int) {
                if (newProgress in 1..99) {
                    progressBar.visibility = View.VISIBLE
                    progressBar.progress = newProgress
                } else {
                    progressBar.visibility = View.GONE
                }
            }

            override fun onShowFileChooser(
                view: WebView,
                callback: ValueCallback<Array<Uri>>,
                params: FileChooserParams,
            ): Boolean {
                filePathCallback?.onReceiveValue(null)
                filePathCallback = callback
                return try {
                    val intent = params.createIntent()
                    fileChooserLauncher.launch(intent)
                    true
                } catch (_: ActivityNotFoundException) {
                    filePathCallback?.onReceiveValue(null)
                    filePathCallback = null
                    false
                }
            }

            override fun onCreateWindow(
                view: WebView,
                isDialog: Boolean,
                isUserGesture: Boolean,
                resultMsg: Message,
            ): Boolean {
                if (!isUserGesture) return false
                val temp = WebView(this@MainActivity).apply {
                    webViewClient = object : WebViewClient() {
                        override fun shouldOverrideUrlLoading(
                            v: WebView,
                            request: WebResourceRequest,
                        ): Boolean {
                            val url = request.url.toString()
                            if (ServerConfig.isAllowedExternalUrl(url)) {
                                openExternalUrl(url)
                            }
                            v.destroy()
                            return true
                        }
                    }
                }
                val transport = resultMsg.obj as? WebView.WebViewTransport ?: run {
                    temp.destroy()
                    return false
                }
                transport.webView = temp
                resultMsg.sendToTarget()
                return true
            }
        }

        webView.setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            if (!ServerConfig.isAllowedExternalUrl(url)) {
                Toast.makeText(this, R.string.toast_download_unsupported, Toast.LENGTH_SHORT).show()
                return@setDownloadListener
            }
            try {
                val request = DownloadManager.Request(Uri.parse(url)).apply {
                    if (!mimeType.isNullOrBlank()) setMimeType(mimeType)
                    val cookies = CookieManager.getInstance().getCookie(url)
                    if (!cookies.isNullOrBlank()) addRequestHeader("Cookie", cookies)
                    if (!userAgent.isNullOrBlank()) addRequestHeader("User-Agent", userAgent)
                    val fileName = URLUtil.guessFileName(url, contentDisposition, mimeType)
                    setTitle(fileName)
                    setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName)
                }
                val dm = getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
                dm.enqueue(request)
                Toast.makeText(this, R.string.toast_download_started, Toast.LENGTH_SHORT).show()
            } catch (_: Exception) {
                openExternalUrl(url)
            }
        }
    }

    private fun openExternalUrl(url: String) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, R.string.toast_no_browser, Toast.LENGTH_SHORT).show()
        }
    }

    private fun hideKeyboard() {
        val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
        imm?.hideSoftInputFromWindow(serverUrlInput.windowToken, 0)
    }
}
