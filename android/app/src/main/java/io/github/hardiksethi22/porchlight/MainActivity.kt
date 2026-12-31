package io.github.hardiksethi22.porchlight

import android.annotation.SuppressLint
import android.app.Dialog
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.net.http.SslError
import android.os.Bundle
import android.os.Environment
import android.os.Message
import android.text.Editable
import android.text.TextUtils
import android.text.TextWatcher
import android.util.TypedValue
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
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
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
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
        const val USER_AGENT_MARKER = "PorchlightAndroid"
        const val MAX_CONTENT_WIDTH_DP = 520f
        const val LOADING_FADE_MS = 220L
    }

    private lateinit var rootContainer: FrameLayout
    private lateinit var webContainer: FrameLayout
    private lateinit var webView: WebView
    private lateinit var progressBar: ProgressBar
    private lateinit var loadingContainer: FrameLayout
    private lateinit var loadingStatusText: TextView
    private lateinit var setupContainer: ScrollView
    private lateinit var setupInnerColumn: LinearLayout
    private lateinit var urlInputWrapper: LinearLayout
    private lateinit var serverUrlInput: EditText
    private lateinit var clearUrlButton: ImageButton
    private lateinit var urlStatusText: TextView
    private lateinit var recentContainer: LinearLayout
    private lateinit var recentList: LinearLayout
    private lateinit var errorContainer: ScrollView
    private lateinit var errorCard: LinearLayout
    private lateinit var errorTitleText: TextView
    private lateinit var errorHintText: TextView
    private lateinit var errorMessageText: TextView
    private lateinit var errorUrlChip: LinearLayout
    private lateinit var errorUrlText: TextView

    private lateinit var assetLoader: WebViewAssetLoader
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var quickActionsDialog: Dialog? = null
    private var activeOriginUrl: String? = null
    private var activeMode: String = MODE_LIVE
    private var lastFailedUrl: String? = null
    private var webViewInitialized = false
    private var isLoadingOverlayFading = false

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
        applyMaxContentWidth(setupInnerColumn)
        applyMaxContentWidth(errorCard)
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

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        applyMaxContentWidth(setupInnerColumn)
        applyMaxContentWidth(errorCard)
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
        quickActionsDialog?.dismiss()
        quickActionsDialog = null
        loadingContainer.animate().cancel()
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
        loadingContainer = findViewById(R.id.loadingContainer)
        loadingStatusText = findViewById(R.id.loadingStatusText)
        setupContainer = findViewById(R.id.setupContainer)
        setupInnerColumn = findViewById(R.id.setupInnerColumn)
        urlInputWrapper = findViewById(R.id.urlInputWrapper)
        serverUrlInput = findViewById(R.id.serverUrlInput)
        clearUrlButton = findViewById(R.id.clearUrlButton)
        urlStatusText = findViewById(R.id.urlStatusText)
        recentContainer = findViewById(R.id.recentContainer)
        recentList = findViewById(R.id.recentList)
        errorContainer = findViewById(R.id.errorContainer)
        errorCard = findViewById(R.id.errorCard)
        errorTitleText = findViewById(R.id.errorTitleText)
        errorHintText = findViewById(R.id.errorHintText)
        errorMessageText = findViewById(R.id.errorMessageText)
        errorUrlChip = findViewById(R.id.errorUrlChip)
        errorUrlText = findViewById(R.id.errorUrlText)
    }

    private fun applyMaxContentWidth(view: View) {
        val maxPx = dp(MAX_CONTENT_WIDTH_DP)
        val availablePx = resources.displayMetrics.widthPixels - dp(40f)
        val desiredWidth = if (availablePx > maxPx) maxPx else ViewGroup.LayoutParams.MATCH_PARENT
        val params = view.layoutParams ?: return
        if (params.width != desiredWidth) {
            params.width = desiredWidth
            view.layoutParams = params
        }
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
        serverUrlInput.setOnFocusChangeListener { _, hasFocus ->
            urlInputWrapper.isSelected = hasFocus
        }
        serverUrlInput.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                val raw = s?.toString().orEmpty()
                clearUrlButton.visibility = if (raw.isNotEmpty()) View.VISIBLE else View.GONE
                updateUrlPreview(raw)
            }
        })
        clearUrlButton.setOnClickListener { view ->
            view.performTapHaptic()
            serverUrlInput.text?.clear()
            serverUrlInput.requestFocus()
        }

        findViewById<TextView>(R.id.chipHttps).setOnClickListener { view ->
            applyHelperChip(view, getString(R.string.setup_chip_https))
        }
        findViewById<TextView>(R.id.chipHttp).setOnClickListener { view ->
            applyHelperChip(view, getString(R.string.setup_chip_http))
        }
        findViewById<TextView>(R.id.chipTsNet).setOnClickListener { view ->
            applyHelperChip(view, getString(R.string.setup_chip_ts_net))
        }

        findViewById<Button>(R.id.connectButton).setOnClickListener { view ->
            view.performTapHaptic()
            submitServerUrl()
        }
        findViewById<LinearLayout>(R.id.demoButton).setOnClickListener { view ->
            view.performTapHaptic()
            hideKeyboard()
            openOfflineDemo()
        }
        serverUrlInput.setOnEditorActionListener { view, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_GO || actionId == EditorInfo.IME_ACTION_DONE) {
                view.performTapHaptic()
                submitServerUrl()
                true
            } else {
                false
            }
        }

        errorUrlChip.setOnClickListener { view ->
            val target = errorUrlText.text?.toString().orEmpty()
            if (target.isBlank()) return@setOnClickListener
            view.performTapHaptic()
            copyToClipboard(target)
        }
        findViewById<Button>(R.id.retryButton).setOnClickListener { view ->
            view.performTapHaptic()
            val target = lastFailedUrl ?: activeOriginUrl
            if (target != null) {
                if (activeMode == MODE_DEMO) openOfflineDemo() else openLiveServer(target)
            } else {
                showSetupScreen()
            }
        }
        findViewById<Button>(R.id.openBrowserButton).setOnClickListener { view ->
            view.performTapHaptic()
            val target = lastFailedUrl ?: activeOriginUrl
            if (target != null && ServerConfig.isAllowedExternalUrl(target)) {
                openExternalUrl(target)
            } else {
                Toast.makeText(this, R.string.toast_no_browser, Toast.LENGTH_SHORT).show()
            }
        }
        findViewById<Button>(R.id.changeServerButton).setOnClickListener { view ->
            view.performTapHaptic()
            showSetupScreen()
        }
    }

    private fun applyHelperChip(view: View, helper: String) {
        view.performTapHaptic()
        val current = serverUrlInput.text?.toString().orEmpty()
        val updated = ServerConfig.applyUrlHelper(current, helper)
        if (updated != current) {
            serverUrlInput.setText(updated)
            serverUrlInput.setSelection(updated.length)
        }
        serverUrlInput.requestFocus()
    }

    private fun updateUrlPreview(raw: String) {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) {
            urlStatusText.text = getString(R.string.setup_url_tip)
            urlStatusText.setTextColor(ContextCompat.getColor(this, R.color.ink_3))
            return
        }
        val result = ServerConfig.normalizeServerUrl(trimmed)
        result.onSuccess { normalized ->
            urlStatusText.text = getString(R.string.setup_url_preview, normalized)
            urlStatusText.setTextColor(ContextCompat.getColor(this, R.color.accent_amber))
        }.onFailure { err ->
            val hasHardSyntaxError = trimmed.contains(' ') ||
                trimmed.contains('@') ||
                (trimmed.contains("://") &&
                    !trimmed.startsWith("http://", ignoreCase = true) &&
                    !trimmed.startsWith("https://", ignoreCase = true))
            if (hasHardSyntaxError) {
                urlStatusText.text = err.message ?: getString(R.string.setup_url_tip)
                urlStatusText.setTextColor(ContextCompat.getColor(this, R.color.accent_err))
            } else {
                urlStatusText.text = getString(R.string.setup_url_tip)
                urlStatusText.setTextColor(ContextCompat.getColor(this, R.color.ink_3))
            }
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
        quickActionsDialog?.dismiss()
        val dialog = Dialog(this, R.style.Theme_Porchlight_BottomSheet)
        val sheetView = layoutInflater.inflate(R.layout.dialog_quick_actions, FrameLayout(this), false)
        dialog.setContentView(sheetView)
        dialog.setCanceledOnTouchOutside(true)

        val sheetRoot = sheetView.findViewById<LinearLayout>(R.id.sheetRoot)
        val baseBottomPadding = dp(16f)
        ViewCompat.setOnApplyWindowInsetsListener(sheetRoot) { view, windowInsets ->
            val navInsets = windowInsets.getInsets(WindowInsetsCompat.Type.navigationBars())
            view.setPaddingRelative(view.paddingStart, view.paddingTop, view.paddingEnd, baseBottomPadding + navInsets.bottom)
            windowInsets
        }

        val subtitle = sheetView.findViewById<TextView>(R.id.sheetSubtitleText)
        val currentUrl = activeOriginUrl
        if (activeMode == MODE_DEMO) {
            subtitle.text = getString(R.string.dialog_subtitle_demo)
        } else {
            val host = currentUrl?.let { ServerConfig.formatDisplayHost(it) }.orEmpty()
            subtitle.text = getString(R.string.dialog_subtitle_live, host)
        }

        val openBrowserRow = sheetView.findViewById<LinearLayout>(R.id.actionOpenBrowser)
        val canOpenExternally = activeMode == MODE_LIVE &&
            currentUrl != null &&
            ServerConfig.isAllowedExternalUrl(currentUrl)
        openBrowserRow.visibility = if (canOpenExternally) View.VISIBLE else View.GONE

        sheetView.findViewById<LinearLayout>(R.id.actionSwitchServer).setOnClickListener { view ->
            view.performTapHaptic()
            dialog.dismiss()
            showSetupScreen()
        }
        sheetView.findViewById<LinearLayout>(R.id.actionReload).setOnClickListener { view ->
            view.performTapHaptic()
            dialog.dismiss()
            if (webViewInitialized) {
                showLoadingOverlay(
                    if (activeMode == MODE_DEMO) R.string.loading_demo else R.string.loading_connecting,
                )
                webView.reload()
            }
        }
        openBrowserRow.setOnClickListener { view ->
            view.performTapHaptic()
            dialog.dismiss()
            if (currentUrl != null && ServerConfig.isAllowedExternalUrl(currentUrl)) {
                openExternalUrl(currentUrl)
            }
        }
        sheetView.findViewById<LinearLayout>(R.id.actionClearCacheReload).setOnClickListener { view ->
            view.performTapHaptic()
            dialog.dismiss()
            if (webViewInitialized) {
                webView.clearCache(true)
                Toast.makeText(this, R.string.toast_cache_cleared, Toast.LENGTH_SHORT).show()
                showLoadingOverlay(
                    if (activeMode == MODE_DEMO) R.string.loading_demo else R.string.loading_connecting,
                )
                webView.reload()
            }
        }
        sheetView.findViewById<LinearLayout>(R.id.actionExit).setOnClickListener { view ->
            view.performTapHaptic()
            dialog.dismiss()
            finish()
        }
        sheetView.findViewById<Button>(R.id.actionCancel).setOnClickListener { view ->
            view.performTapHaptic()
            dialog.dismiss()
        }

        dialog.setOnDismissListener {
            if (quickActionsDialog === dialog) {
                quickActionsDialog = null
            }
        }
        dialog.window?.apply {
            setGravity(Gravity.BOTTOM)
            setLayout(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.WRAP_CONTENT)
        }
        quickActionsDialog = dialog
        dialog.show()
        ViewCompat.requestApplyInsets(sheetRoot)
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
            updateUrlPreview(normalized)
            hideKeyboard()
            saveServerUrl(normalized)
            openLiveServer(normalized)
        }.onFailure { err ->
            urlStatusText.text = err.message ?: getString(R.string.setup_url_tip)
            urlStatusText.setTextColor(ContextCompat.getColor(this, R.color.accent_err))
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

    private fun removeRecentServer(url: String) {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val updated = ServerConfig.removeRecentServer(loadRecentServers(), url)
        prefs.edit()
            .putString(KEY_RECENT_SERVERS, updated.joinToString("\n"))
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
        val dp4 = dp(4f)
        val dp6 = dp(6f)
        val dp10 = dp(10f)
        val dp12 = dp(12f)
        val dp13 = dp(13f)
        val dp14 = dp(14f)
        val dp18 = dp(18f)
        val dp48 = dp(48f)
        val dp56 = dp(56f)

        for (url in recents) {
            val card = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                isBaselineAligned = false
                minimumHeight = dp56
                background = ContextCompat.getDrawable(this@MainActivity, R.drawable.bg_recent_card)
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                ).apply {
                    bottomMargin = dp10
                }
            }

            val connectTarget = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                minimumHeight = dp56
                isClickable = true
                isFocusable = true
                background = ContextCompat.getDrawable(this@MainActivity, R.drawable.bg_recent_row_ripple)
                setPaddingRelative(dp14, dp10, dp6, dp10)
                layoutParams = LinearLayout.LayoutParams(
                    0,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    1f,
                )
                setOnClickListener { view ->
                    view.performTapHaptic()
                    serverUrlInput.setText(url)
                    serverUrlInput.setSelection(url.length)
                    hideKeyboard()
                    saveServerUrl(url)
                    openLiveServer(url)
                }
            }

            val serverIcon = ImageView(this).apply {
                setImageResource(R.drawable.ic_server)
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                layoutParams = LinearLayout.LayoutParams(dp18, dp18)
            }

            val labels = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                layoutParams = LinearLayout.LayoutParams(
                    0,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    1f,
                ).apply {
                    marginStart = dp12
                }
            }

            val hostText = TextView(this).apply {
                text = ServerConfig.formatDisplayHost(url)
                textSize = 14f
                typeface = Typeface.MONOSPACE
                setTextColor(ContextCompat.getColor(this@MainActivity, R.color.ink_1))
                maxLines = 1
                ellipsize = TextUtils.TruncateAt.MIDDLE
            }

            val metaText = TextView(this).apply {
                text = getString(R.string.recent_server_meta, ServerConfig.schemeLabel(url))
                textSize = 12f
                setTextColor(ContextCompat.getColor(this@MainActivity, R.color.ink_3))
                maxLines = 1
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                ).apply {
                    topMargin = dp(2f)
                }
            }

            labels.addView(hostText)
            labels.addView(metaText)
            connectTarget.addView(serverIcon)
            connectTarget.addView(labels)

            val removeButton = ImageButton(this).apply {
                setImageResource(R.drawable.ic_clear)
                scaleType = ImageView.ScaleType.CENTER_INSIDE
                setPadding(dp13, dp13, dp13, dp13)
                background = ContextCompat.getDrawable(this@MainActivity, R.drawable.bg_icon_button)
                contentDescription = getString(R.string.cd_remove_recent_server, url)
                layoutParams = LinearLayout.LayoutParams(dp48, dp48).apply {
                    marginEnd = dp4
                }
                setOnClickListener { view ->
                    view.performTapHaptic()
                    removeRecentServer(url)
                }
            }

            card.addView(connectTarget)
            card.addView(removeButton)
            recentList.addView(card)
        }
    }

    private fun resetNativeChromeColors() {
        val bg = ContextCompat.getColor(this, R.color.bg_canvas)
        rootContainer.setBackgroundColor(bg)
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.isAppearanceLightStatusBars = false
        controller.isAppearanceLightNavigationBars = false
    }

    private fun showLoadingOverlay(statusResId: Int) {
        loadingContainer.animate().cancel()
        isLoadingOverlayFading = false
        loadingStatusText.setText(statusResId)
        loadingContainer.alpha = 1f
        loadingContainer.visibility = View.VISIBLE
    }

    private fun fadeOutLoadingOverlay() {
        if (loadingContainer.visibility != View.VISIBLE || isLoadingOverlayFading) return
        isLoadingOverlayFading = true
        loadingContainer.animate()
            .alpha(0f)
            .setDuration(LOADING_FADE_MS)
            .withEndAction {
                isLoadingOverlayFading = false
                loadingContainer.visibility = View.GONE
                loadingContainer.alpha = 1f
            }
            .start()
    }

    private fun hideLoadingOverlayImmediately() {
        loadingContainer.animate().cancel()
        isLoadingOverlayFading = false
        loadingContainer.alpha = 1f
        loadingContainer.visibility = View.GONE
    }

    private fun showSetupScreen() {
        hideLoadingOverlayImmediately()
        val saved = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getString(KEY_SERVER_URL, null)
        if (!saved.isNullOrBlank() && serverUrlInput.text.isNullOrBlank()) {
            serverUrlInput.setText(saved)
            serverUrlInput.setSelection(saved.length)
        }
        val currentText = serverUrlInput.text?.toString().orEmpty()
        clearUrlButton.visibility = if (currentText.isNotEmpty()) View.VISIBLE else View.GONE
        updateUrlPreview(currentText)
        resetNativeChromeColors()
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
        showLoadingOverlay(R.string.loading_demo)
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
        showLoadingOverlay(R.string.loading_connecting)
        webView.loadUrl(url)
    }

    private fun showConnectionError(
        url: String,
        detail: String,
        errorCode: Int? = null,
        isSslError: Boolean = false,
    ) {
        hideLoadingOverlayImmediately()
        progressBar.visibility = View.GONE
        resetNativeChromeColors()
        lastFailedUrl = url
        errorTitleText.setText(if (isSslError) R.string.error_title_tls else R.string.error_title)
        errorHintText.text = ServerConfig.classifyErrorHint(
            errorCode = errorCode,
            description = detail,
            isSslError = isSslError,
        )
        errorMessageText.text = detail
        errorMessageText.visibility = if (detail.isNotBlank()) View.VISIBLE else View.GONE
        errorUrlText.text = url
        errorUrlChip.contentDescription = getString(R.string.cd_copy_error_url, url)
        setupContainer.visibility = View.GONE
        webContainer.visibility = View.GONE
        errorContainer.visibility = View.VISIBLE
    }

    private fun copyToClipboard(text: String) {
        val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
        val clip = ClipData.newPlainText(getString(R.string.clip_label_server_url), text)
        clipboard.setPrimaryClip(clip)
        Toast.makeText(this, R.string.toast_url_copied, Toast.LENGTH_SHORT).show()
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
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setGeolocationEnabled(false)
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = true
            useWideViewPort = true
            loadWithOverviewMode = false
            builtInZoomControls = false
            displayZoomControls = false
            mediaPlaybackRequiresUserGesture = true
            val defaultUa = userAgentString.orEmpty()
            if (!defaultUa.contains(USER_AGENT_MARKER)) {
                userAgentString = if (defaultUa.isBlank()) USER_AGENT_MARKER else "$defaultUa $USER_AGENT_MARKER"
            }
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
                if (webContainer.visibility == View.VISIBLE) {
                    fadeOutLoadingOverlay()
                    syncSystemBarAppearanceFromWeb()
                }
            }

            override fun onReceivedError(
                view: WebView,
                request: WebResourceRequest,
                error: WebResourceError,
            ) {
                super.onReceivedError(view, request, error)
                if (!request.isForMainFrame) return
                val rawDesc = error.description?.toString()?.takeIf { it.isNotBlank() }
                val detail = if (rawDesc != null) {
                    getString(R.string.error_code_detail, rawDesc, error.errorCode)
                } else {
                    getString(R.string.error_default_detail)
                }
                showConnectionError(
                    url = request.url.toString(),
                    detail = detail,
                    errorCode = error.errorCode,
                    isSslError = false,
                )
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
                    url = failedUrl,
                    detail = getString(R.string.error_tls_detail, error.primaryError),
                    errorCode = error.primaryError,
                    isSslError = true,
                )
            }

            override fun onRenderProcessGone(
                view: WebView,
                detail: RenderProcessGoneDetail,
            ): Boolean {
                val failedUrl = activeOriginUrl.orEmpty()
                hideLoadingOverlayImmediately()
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
                    url = failedUrl,
                    detail = getString(R.string.error_render_gone),
                )
                return true
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView, newProgress: Int) {
                if (loadingContainer.visibility == View.VISIBLE) {
                    progressBar.visibility = View.GONE
                    return
                }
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

    private fun dp(value: Float): Int {
        return TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, resources.displayMetrics).toInt()
    }

    private fun View.performTapHaptic() {
        performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
    }
}
