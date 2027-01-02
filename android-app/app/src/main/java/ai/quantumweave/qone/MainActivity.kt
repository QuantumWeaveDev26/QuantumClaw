package ai.quantumweave.qone

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Message
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.provider.Settings
import android.speech.RecognizerIntent
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.isVisible
import androidx.core.view.updatePadding
import ai.quantumweave.qone.databinding.ActivityMainBinding
import com.google.android.material.snackbar.Snackbar
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean

class MainActivity : AppCompatActivity(), QoneJsBridge.HostCallbacks {

    private lateinit var binding: ActivityMainBinding
    private lateinit var prefs: QonePreferences
    private lateinit var biometricLockManager: BiometricLockManager

    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingCameraUri: Uri? = null
    private var pendingVoiceCommand: String? = null
    private var pendingSharedFileJson: String = ""
    private var pendingExternalDeepLink: Pair<String, String>? = null

    private var currentActiveTab: String = "today"
    private var suppressBottomNavListener: Boolean = false
    private var isAppLocked: Boolean = false
    private var isBiometricPromptActive: Boolean = false
    private var suppressNextResumeLock: Boolean = false
    private var wasBackgrounded: Boolean = false
    private var lastLoadedUrl: String = QoneConfig.TODAY_URL
    private var pageLoadReady: Boolean = false
    private var isVoiceFabRequestedByWeb: Boolean = false
    private var isKeyboardCurrentlyVisible: Boolean = false
    private var hasShownAutopilotSnackbarThisSession: Boolean = false

    @Volatile
    private var hasRegisteredDeviceThisLaunch: Boolean = false
    private val isDeviceRegistrationInFlight = AtomicBoolean(false)

    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    private val notificationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            QoneNotificationWorker.triggerImmediateSync(this)
        }
    }

    private val locationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { permissions ->
        val granted = permissions[Manifest.permission.ACCESS_FINE_LOCATION] == true ||
            permissions[Manifest.permission.ACCESS_COARSE_LOCATION] == true
        if (granted) {
            syncLocationAndNotifyWeb(force = true)
        }
    }

    private val voiceRecognizerLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            val matches = result.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
            val transcript = matches?.firstOrNull()?.trim().orEmpty()
            if (transcript.isNotEmpty()) {
                dispatchVoiceCommandToWeb(transcript)
            }
        }
    }

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = filePathCallback
        filePathCallback = null
        if (callback == null) return@registerForActivityResult

        val uris = extractChooserUris(result.resultCode, result.data)
        callback.onReceiveValue(uris)
        pendingCameraUri = null
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        val splashScreen = installSplashScreen()
        super.onCreate(savedInstanceState)

        val isNightMode = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES
        val obsidian = ContextCompat.getColor(this, R.color.qone_obsidian)

        enableEdgeToEdge(
            statusBarStyle = if (isNightMode) {
                SystemBarStyle.dark(obsidian)
            } else {
                SystemBarStyle.light(Color.WHITE, Color.WHITE)
            },
            navigationBarStyle = SystemBarStyle.dark(obsidian)
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isNavigationBarContrastEnforced = false
        }

        prefs = QonePreferences(this)
        biometricLockManager = BiometricLockManager(this)

        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)
        binding.rootContainer.setBackgroundColor(if (isNightMode) obsidian else Color.WHITE)

        splashScreen.setKeepOnScreenCondition { false }

        setupWindowInsets()
        setupWebView()
        setupSwipeRefresh()
        setupBottomNavigation()
        setupVoiceFab()
        setupOfflineCard()
        setupBiometricLockUi()
        setupBackNavigation()
        registerNetworkObserver()

        if (prefs.isBiometricLockEnabled && biometricLockManager.canAuthenticate()) {
            lockApp(triggerPromptImmediately = true)
        }

        val initialUrl = resolveIntentTargetUrl(intent) ?: QoneConfig.TODAY_URL
        loadUrlSafely(initialUrl)
        handleNotificationDeepLinkIntent(intent)

        requestNotificationPermissionIfNeeded()

        if (AutopilotBridgeImpl.isAutopilotFlavor() &&
            !AutopilotBridgeImpl.isAccessibilityEnabled(this) &&
            !prefs.hasDismissedAutopilotPrompt
        ) {
            binding.root.postDelayed({
                maybeShowAutopilotOnboardingSnackbar()
            }, 1400L)
        }

        if (AutopilotBridgeImpl.isAutopilotFlavor()) {
            binding.root.postDelayed({
                AutopilotBridgeImpl.checkForAppUpdate(this, binding.rootContainer)
            }, 3500L)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val handledDeepLink = handleNotificationDeepLinkIntent(intent)
        val targetUrl = resolveIntentTargetUrl(intent)
        if (!handledDeepLink && !targetUrl.isNullOrBlank()) {
            loadUrlSafely(targetUrl)
        }
    }

    override fun onResume() {
        super.onResume()
        binding.qoneWebView.onResume()
        if (wasBackgrounded) {
            wasBackgrounded = false
            if (suppressNextResumeLock) {
                suppressNextResumeLock = false
            } else if (prefs.isBiometricLockEnabled && biometricLockManager.canAuthenticate() && !isAppLocked) {
                lockApp(triggerPromptImmediately = true)
            }
        }
    }

    override fun onPause() {
        super.onPause()
        binding.qoneWebView.onPause()
        runCatching { CookieManager.getInstance().flush() }
    }

    override fun onStop() {
        super.onStop()
        if (!isChangingConfigurations) {
            wasBackgrounded = true
            if (prefs.isBiometricLockEnabled && !suppressNextResumeLock) {
                // Hide workspace immediately in Recent Apps snapshot
                showLockedOverlayVisualOnly()
            }
        }
    }

    override fun onDestroy() {
        unregisterNetworkObserver()
        filePathCallback?.onReceiveValue(null)
        filePathCallback = null
        binding.qoneWebView.apply {
            removeJavascriptInterface(JS_BRIDGE_NAME)
            stopLoading()
            destroy()
        }
        super.onDestroy()
    }

    private fun setupWindowInsets() {
        ViewCompat.setOnApplyWindowInsetsListener(binding.rootContainer) { _, insets ->
            val systemBars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            val imeInsets = insets.getInsets(WindowInsetsCompat.Type.ime())
            val isKeyboardVisible = imeInsets.bottom > systemBars.bottom
            isKeyboardCurrentlyVisible = isKeyboardVisible

            binding.rootContainer.updatePadding(
                left = systemBars.left,
                top = systemBars.top,
                right = systemBars.right
            )

            if (isKeyboardVisible) {
                binding.bottomNav.isVisible = false
                binding.bottomNavDivider.isVisible = false
                binding.voiceFab.isVisible = false
                binding.rootContainer.updatePadding(bottom = imeInsets.bottom)
                binding.bottomNav.updatePadding(bottom = 0)
            } else {
                val hideChrome = QoneConfig.shouldHideChromeForUrl(binding.qoneWebView.url ?: lastLoadedUrl)
                binding.bottomNav.isVisible = !hideChrome
                binding.bottomNavDivider.isVisible = !hideChrome
                binding.voiceFab.isVisible = isVoiceFabRequestedByWeb && !hideChrome
                if (hideChrome) {
                    binding.rootContainer.updatePadding(bottom = systemBars.bottom)
                    binding.bottomNav.updatePadding(bottom = 0)
                } else {
                    binding.rootContainer.updatePadding(bottom = 0)
                    binding.bottomNav.updatePadding(bottom = systemBars.bottom)
                }
            }

            insets
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView() {
        val webView = binding.qoneWebView
        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(webView, true)

        webView.isHorizontalScrollBarEnabled = false
        webView.overScrollMode = View.OVER_SCROLL_NEVER

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = true
            allowContentAccess = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            useWideViewPort = true
            loadWithOverviewMode = true
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            textZoom = 100
            javaScriptCanOpenWindowsAutomatically = true
            setSupportMultipleWindows(true)
            cacheMode = WebSettings.LOAD_DEFAULT
            userAgentString = "$userAgentString ${QoneConfig.USER_AGENT_TAG}"
        }

        webView.addJavascriptInterface(QoneJsBridge(this), JS_BRIDGE_NAME)

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val url = request?.url?.toString() ?: return false
                return handleInterceptedUrl(url)
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                pageLoadReady = false
                isVoiceFabRequestedByWeb = false
                if (!url.isNullOrBlank()) {
                    lastLoadedUrl = url
                    updateChromeForUrl(url)
                }
                binding.pageProgressBar.isVisible = true
                binding.pageProgressBar.progress = 15
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                pageLoadReady = true
                binding.swipeRefreshLayout.isRefreshing = false
                binding.pageProgressBar.isVisible = false
                runCatching { CookieManager.getInstance().flush() }

                if (!url.isNullOrBlank()) {
                    lastLoadedUrl = url
                    updateChromeForUrl(url)
                    if (isTodayWorkspaceUrl(url)) {
                        maybeRegisterAndroidDevice()
                        maybeSyncLocationOnTodayLoad()
                        maybeNudgeAutopilotPoll()
                    }
                }

                // Trigger a background notification sync check once logged in
                QoneNotificationWorker.triggerImmediateSync(this@MainActivity)

                val queuedVoice = pendingVoiceCommand
                if (!queuedVoice.isNullOrBlank() && url?.contains("/today") == true) {
                    pendingVoiceCommand = null
                    executeVoiceEventJs(queuedVoice)
                }
            }

            override fun doUpdateVisitedHistory(view: WebView?, url: String?, isReload: Boolean) {
                super.doUpdateVisitedHistory(view, url, isReload)
                if (!url.isNullOrBlank()) {
                    lastLoadedUrl = url
                    updateChromeForUrl(url)
                    if (isTodayWorkspaceUrl(url)) {
                        maybeRegisterAndroidDevice()
                        maybeSyncLocationOnTodayLoad()
                    }
                }
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                super.onReceivedError(view, request, error)
                if (request?.isForMainFrame == true) {
                    binding.swipeRefreshLayout.isRefreshing = false
                    binding.pageProgressBar.isVisible = false
                    showOfflineOverlay(true)
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                super.onProgressChanged(view, newProgress)
                if (newProgress in 1..99) {
                    binding.pageProgressBar.isVisible = true
                    binding.pageProgressBar.progress = newProgress
                } else {
                    binding.pageProgressBar.isVisible = false
                }
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                this@MainActivity.filePathCallback?.onReceiveValue(null)
                this@MainActivity.filePathCallback = filePathCallback
                launchFileChooser(fileChooserParams)
                return true
            }

            override fun onCreateWindow(
                view: WebView?,
                isDialog: Boolean,
                isUserGesture: Boolean,
                resultMsg: Message?
            ): Boolean {
                val targetUrl = view?.hitTestResult?.extra
                if (!targetUrl.isNullOrBlank()) {
                    if (QoneConfig.shouldOpenInCustomTab(targetUrl)) {
                        CustomTabHelper.openUrl(this@MainActivity, targetUrl)
                    } else if (QoneConfig.isInternalQoneUrl(targetUrl)) {
                        loadUrlSafely(targetUrl)
                    } else {
                        CustomTabHelper.openUrl(this@MainActivity, targetUrl)
                    }
                    return false
                }

                // Fallback temporary WebView to capture window.open() target URLs
                val transport = resultMsg?.obj as? WebView.WebViewTransport ?: return false
                val tempWebView = WebView(this@MainActivity)
                tempWebView.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(
                        v: WebView?,
                        request: WebResourceRequest?
                    ): Boolean {
                        val url = request?.url?.toString()
                        if (!url.isNullOrBlank()) {
                            if (QoneConfig.shouldOpenInCustomTab(url)) {
                                CustomTabHelper.openUrl(this@MainActivity, url)
                            } else {
                                loadUrlSafely(url)
                            }
                        }
                        v?.destroy()
                        return true
                    }
                }
                transport.webView = tempWebView
                resultMsg.sendToTarget()
                return true
            }
        }
    }

    private fun handleInterceptedUrl(url: String): Boolean {
        val uri = runCatching { Uri.parse(url) }.getOrNull() ?: return false
        val scheme = uri.scheme?.lowercase().orEmpty()

        // Custom qone:// deep link inside WebView
        if (scheme == QoneConfig.CUSTOM_SCHEME) {
            val resolved = QoneConfig.resolveDeepLinkUri(uri)
            if (!resolved.isNullOrBlank()) {
                loadUrlSafely(resolved)
            }
            return true
        }

        // Native intents like tel:, mailto:, whatsapp:, upi:, geo:, super-apps (never intent:)
        if (scheme != "http" && scheme != "https") {
            if (scheme == "intent" || scheme !in ALLOWED_WEBVIEW_NATIVE_SCHEMES) {
                return true
            }
            runCatching {
                suppressNextResumeLock = true
                startActivity(Intent(Intent.ACTION_VIEW, uri))
            }
            return true
        }

        // Google OAuth, /api/oauth/google/, and external links open in Chrome Custom Tabs
        if (QoneConfig.shouldOpenInCustomTab(url)) {
            CustomTabHelper.openUrl(this, url)
            return true
        }

        return false
    }

    private fun setupSwipeRefresh() {
        val emerald = ContextCompat.getColor(this, R.color.qone_emerald)
        val surface = ContextCompat.getColor(this, R.color.qone_card_bg)
        binding.swipeRefreshLayout.setColorSchemeColors(emerald)
        binding.swipeRefreshLayout.setProgressBackgroundColorSchemeColor(surface)
        binding.swipeRefreshLayout.setDistanceToTriggerSync(300)
        // Disable drag-to-refresh by default on interactive SPA shells (/today, /browser)
        // so scrolling up inside inner chat threads never accidentally triggers a reload.
        binding.swipeRefreshLayout.isEnabled = false
        binding.swipeRefreshLayout.setOnChildScrollUpCallback { _, _ ->
            binding.qoneWebView.scrollY > 0 ||
                isInteractiveAppShellUrl(binding.qoneWebView.url ?: lastLoadedUrl)
        }
        binding.swipeRefreshLayout.setOnRefreshListener {
            if (isNetworkAvailable()) {
                showOfflineOverlay(false)
                binding.qoneWebView.reload()
            } else {
                binding.swipeRefreshLayout.isRefreshing = false
                showOfflineOverlay(true)
            }
        }
    }

    private fun isInteractiveAppShellUrl(url: String?): Boolean {
        if (url.isNullOrBlank()) return true
        val uri = runCatching { Uri.parse(url) }.getOrNull() ?: return false
        val path = uri.path?.lowercase().orEmpty()
        return path.isEmpty() ||
            path == "/" ||
            path.startsWith("/today") ||
            path.startsWith("/browser")
    }

    private fun updateSwipeRefreshForUrl(url: String?) {
        val disablePullToRefresh = isInteractiveAppShellUrl(url)
        if (disablePullToRefresh && binding.swipeRefreshLayout.isRefreshing) {
            binding.swipeRefreshLayout.isRefreshing = false
        }
        binding.swipeRefreshLayout.isEnabled = !disablePullToRefresh
    }

    private fun setupBottomNavigation() {
        binding.bottomNav.setOnItemSelectedListener { item ->
            if (suppressBottomNavListener) return@setOnItemSelectedListener true
            onVibrateLight()
            val tab = when (item.itemId) {
                R.id.nav_today -> "today"
                R.id.nav_inbox -> "inbox"
                R.id.nav_work -> "work"
                R.id.nav_browser -> "browser"
                R.id.nav_settings -> "settings"
                else -> return@setOnItemSelectedListener false
            }
            navigateToTab(tab)
            true
        }

        binding.bottomNav.setOnItemReselectedListener { item ->
            val tab = when (item.itemId) {
                R.id.nav_today -> "today"
                R.id.nav_inbox -> "inbox"
                R.id.nav_work -> "work"
                R.id.nav_browser -> "browser"
                R.id.nav_settings -> "settings"
                else -> return@setOnItemReselectedListener
            }
            navigateToTab(tab)
        }
    }

    private fun navigateToTab(tab: String) {
        currentActiveTab = tab
        if (tab == "browser") {
            val currentUrl = binding.qoneWebView.url.orEmpty()
            if (!currentUrl.contains("/browser")) {
                loadUrlSafely(QoneConfig.BROWSER_URL)
            } else {
                dispatchNavigateEventJs(tab)
            }
            return
        }

        val currentUrl = binding.qoneWebView.url.orEmpty()
        if (pageLoadReady && currentUrl.startsWith(QoneConfig.TODAY_URL)) {
            dispatchNavigateEventJs(tab)
        } else {
            loadUrlSafely(QoneConfig.urlForTab(tab))
        }
    }

    private fun dispatchNavigateEventJs(tab: String) {
        val quotedTab = JSONObject.quote(tab)
        val fallbackUrl = JSONObject.quote(QoneConfig.urlForTab(tab))
        val js = """
            (function() {
              try {
                var evt = new CustomEvent('qone:navigate', {
                  detail: { tab: $quotedTab },
                  cancelable: true
                });
                window.dispatchEvent(evt);
                if (typeof window.__qoneSetTab === 'function') {
                  window.__qoneSetTab($quotedTab);
                } else {
                  var url = new URL(window.location.href);
                  if (url.pathname === '/today') {
                    url.searchParams.set('tab', $quotedTab);
                    window.history.replaceState({}, '', url.toString());
                  } else {
                    window.location.href = $fallbackUrl;
                  }
                }
              } catch (e) {
                window.location.href = $fallbackUrl;
              }
            })();
        """.trimIndent()
        binding.qoneWebView.evaluateJavascript(js, null)
    }

    private fun setupVoiceFab() {
        binding.voiceFab.visibility = View.GONE
        binding.voiceFab.setOnClickListener {
            onVibrateLight()
            launchVoiceInput()
        }
    }

    private fun dispatchVoiceCommandToWeb(transcript: String) {
        val currentUrl = binding.qoneWebView.url.orEmpty()
        if (pageLoadReady && currentUrl.startsWith(QoneConfig.TODAY_URL)) {
            executeVoiceEventJs(transcript)
        } else {
            pendingVoiceCommand = transcript
            syncBottomNavSelection("today")
            loadUrlSafely(QoneConfig.TODAY_URL)
        }
    }

    private fun executeVoiceEventJs(transcript: String) {
        val quotedText = JSONObject.quote(transcript)
        val js = """
            (function() {
              window.dispatchEvent(new CustomEvent('qone:voice-command', {
                detail: { text: $quotedText }
              }));
            })();
        """.trimIndent()
        binding.qoneWebView.evaluateJavascript(js, null)
        Snackbar.make(binding.rootContainer, getString(R.string.voice_sent), Snackbar.LENGTH_SHORT)
            .setAnchorView(binding.bottomNav)
            .show()
    }

    private fun setupOfflineCard() {
        binding.offlineRetryButton.setOnClickListener {
            onVibrateLight()
            if (isNetworkAvailable()) {
                showOfflineOverlay(false)
                val target = lastLoadedUrl.ifBlank { QoneConfig.TODAY_URL }
                binding.qoneWebView.loadUrl(target)
            } else {
                Snackbar.make(
                    binding.rootContainer,
                    getString(R.string.offline_title),
                    Snackbar.LENGTH_SHORT
                ).show()
            }
        }

        binding.offlineSettingsButton.setOnClickListener {
            suppressNextResumeLock = true
            runCatching {
                startActivity(Intent(Settings.ACTION_WIRELESS_SETTINGS))
            }
        }
    }

    private fun showOfflineOverlay(visible: Boolean) {
        binding.offlineOverlay.isVisible = visible
    }

    private fun setupBiometricLockUi() {
        binding.biometricUnlockButton.setOnClickListener {
            promptBiometricUnlock()
        }
    }

    private fun showLockedOverlayVisualOnly() {
        isAppLocked = true
        binding.biometricLockOverlay.isVisible = true
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }

    private fun lockApp(triggerPromptImmediately: Boolean) {
        showLockedOverlayVisualOnly()
        if (triggerPromptImmediately) {
            binding.root.post { promptBiometricUnlock() }
        }
    }

    private fun unlockApp() {
        isAppLocked = false
        isBiometricPromptActive = false
        binding.biometricLockOverlay.isVisible = false
        window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)

        val queuedDeepLink = pendingExternalDeepLink
        if (queuedDeepLink != null) {
            pendingExternalDeepLink = null
            binding.root.post {
                dispatchNotificationDeepLink(queuedDeepLink.first, queuedDeepLink.second)
            }
        }
    }

    private fun promptBiometricUnlock() {
        if (!isAppLocked || isBiometricPromptActive) return
        if (!biometricLockManager.canAuthenticate()) {
            unlockApp()
            return
        }
        isBiometricPromptActive = true
        biometricLockManager.authenticate(
            onSuccess = { unlockApp() },
            onError = {
                isBiometricPromptActive = false
            }
        )
    }

    private fun setupBackNavigation() {
        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    if (isAppLocked) {
                        moveTaskToBack(true)
                        return
                    }
                    if (binding.qoneWebView.canGoBack()) {
                        binding.qoneWebView.goBack()
                    } else if (currentActiveTab != "today") {
                        syncBottomNavSelection("today")
                        navigateToTab("today")
                    } else {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                    }
                }
            }
        )
    }

    private fun resolveIntentTargetUrl(intent: Intent?): String? {
        if (intent == null) return null

        // 1. Explicit target URL from notification tap
        val extraUrl = intent.getStringExtra(QoneConfig.EXTRA_TARGET_URL)
        val extraTab = intent.getStringExtra(QoneConfig.EXTRA_TARGET_TAB)
        if (!extraUrl.isNullOrBlank()) {
            if (!extraTab.isNullOrBlank()) syncBottomNavSelection(extraTab)
            return extraUrl
        }
        if (!extraTab.isNullOrBlank()) {
            syncBottomNavSelection(extraTab)
            return QoneConfig.urlForTab(extraTab)
        }

        // 2. Android System Share Sheet (ACTION_SEND)
        if (intent.action == Intent.ACTION_SEND) {
            return handleIncomingShareIntent(intent)
        }

        // 3. App Links (https://qone.agentarjun.tech) & custom scheme (qone://) & App Shortcuts
        if (intent.action == Intent.ACTION_VIEW && intent.data != null) {
            return QoneConfig.resolveDeepLinkUri(intent.data)
        }

        return null
    }

    private fun handleIncomingShareIntent(intent: Intent): String? {
        val mimeType = intent.type?.lowercase().orEmpty()
        val subject = intent.getStringExtra(Intent.EXTRA_SUBJECT)?.trim().orEmpty()
        val extraText = intent.getStringExtra(Intent.EXTRA_TEXT)?.trim().orEmpty()

        if (mimeType == "text/plain") {
            val combined = listOf(subject, extraText)
                .filter { it.isNotBlank() }
                .joinToString("\n\n")
            if (combined.isBlank()) return null
            pendingSharedFileJson = ""
            return QoneConfig.buildSharedUrl(sharedText = combined, sharedMime = "text/plain")
        }

        if (mimeType.startsWith("image/") || mimeType == "application/pdf") {
            val streamUri: Uri? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
            } else {
                @Suppress("DEPRECATION")
                intent.getParcelableExtra(Intent.EXTRA_STREAM)
            }

            if (streamUri != null) {
                val fileInfo = inspectAndCacheSharedFile(streamUri, mimeType)
                pendingSharedFileJson = fileInfo.toJsonString()
                val summaryPrompt = buildString {
                    append("Shared ")
                    append(if (mimeType == "application/pdf") "PDF document" else "image")
                    append(": ")
                    append(fileInfo.displayName)
                    if (extraText.isNotBlank()) {
                        append("\n")
                        append(extraText)
                    }
                }
                return QoneConfig.buildSharedUrl(
                    sharedText = summaryPrompt,
                    sharedMime = mimeType,
                    sharedName = fileInfo.displayName
                )
            }
        }

        return null
    }

    private fun inspectAndCacheSharedFile(uri: Uri, fallbackMime: String): SharedFileInfo {
        var displayName = "shared_attachment"
        var sizeBytes = -1L

        runCatching {
            contentResolver.query(uri, null, null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
                    if (nameIdx >= 0) {
                        val queriedName = cursor.getString(nameIdx)
                        if (!queriedName.isNullOrBlank()) displayName = queriedName
                    }
                    if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) {
                        sizeBytes = cursor.getLong(sizeIdx)
                    }
                }
            }
        }

        val safeName = displayName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val sharedDir = File(cacheDir, "shared").apply { mkdirs() }
        val cachedFile = File(sharedDir, "${System.currentTimeMillis()}_$safeName")

        runCatching {
            contentResolver.openInputStream(uri)?.use { input ->
                FileOutputStream(cachedFile).use { output ->
                    input.copyTo(output)
                }
            }
            if (sizeBytes < 0) sizeBytes = cachedFile.length()
        }

        val resolvedMime = contentResolver.getType(uri) ?: fallbackMime
        return SharedFileInfo(
            displayName = displayName,
            mimeType = resolvedMime,
            sizeBytes = sizeBytes,
            cachedPath = cachedFile.absolutePath
        )
    }

    private fun launchFileChooser(params: WebChromeClient.FileChooserParams?) {
        suppressNextResumeLock = true

        val acceptTypes = params?.acceptTypes
            ?.filter { it.isNotBlank() }
            ?.toTypedArray()
            ?: arrayOf("*/*")

        val allowMultiple = params?.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE

        val contentIntent = Intent(Intent.ACTION_GET_CONTENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = if (acceptTypes.size == 1 && acceptTypes[0].contains("/")) {
                acceptTypes[0]
            } else {
                "*/*"
            }
            if (acceptTypes.isNotEmpty()) {
                putExtra(Intent.EXTRA_MIME_TYPES, acceptTypes)
            }
            if (allowMultiple) {
                putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            }
        }

        val wantsImage = acceptTypes.isEmpty() ||
            acceptTypes.any { it.contains("image") || it == "*/*" }

        val extraIntents = mutableListOf<Intent>()
        if (wantsImage) {
            createCameraCaptureIntent()?.let { extraIntents.add(it) }
        }

        val chooser = Intent.createChooser(contentIntent, getString(R.string.chooser_title))
        if (extraIntents.isNotEmpty()) {
            chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, extraIntents.toTypedArray())
        }

        runCatching {
            fileChooserLauncher.launch(chooser)
        }.onFailure {
            filePathCallback?.onReceiveValue(null)
            filePathCallback = null
            pendingCameraUri = null
        }
    }

    private fun createCameraCaptureIntent(): Intent? {
        return runCatching {
            val captureIntent = Intent(MediaStore.ACTION_IMAGE_CAPTURE)
            if (captureIntent.resolveActivity(packageManager) == null) return null

            val cameraDir = File(cacheDir, "camera").apply { mkdirs() }
            val photoFile = File(cameraDir, "qone_capture_${System.currentTimeMillis()}.jpg")
            val photoUri = FileProvider.getUriForFile(
                this,
                "$packageName.fileprovider",
                photoFile
            )
            pendingCameraUri = photoUri
            captureIntent.putExtra(MediaStore.EXTRA_OUTPUT, photoUri)
            captureIntent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
            captureIntent
        }.getOrNull()
    }

    private fun extractChooserUris(resultCode: Int, data: Intent?): Array<Uri>? {
        if (resultCode != Activity.RESULT_OK) return null

        val uris = mutableListOf<Uri>()
        val clipData = data?.clipData
        if (clipData != null && clipData.itemCount > 0) {
            for (i in 0 until clipData.itemCount) {
                clipData.getItemAt(i).uri?.let { uris.add(it) }
            }
        } else if (data?.data != null) {
            uris.add(data.data!!)
        } else {
            pendingCameraUri?.let { uris.add(it) }
        }

        return if (uris.isEmpty()) null else uris.toTypedArray()
    }

    private fun loadUrlSafely(url: String) {
        lastLoadedUrl = url
        updateChromeForUrl(url)
        if (!isNetworkAvailable()) {
            showOfflineOverlay(true)
            return
        }
        showOfflineOverlay(false)
        binding.qoneWebView.loadUrl(url)
    }

    private fun updateChromeForUrl(url: String) {
        val hideChrome = QoneConfig.shouldHideChromeForUrl(url)
        val desiredNavVisible = !hideChrome && !isKeyboardCurrentlyVisible
        val chromeChanged = binding.bottomNav.isVisible != desiredNavVisible
        binding.bottomNav.isVisible = desiredNavVisible
        binding.bottomNavDivider.isVisible = desiredNavVisible
        binding.voiceFab.isVisible = isVoiceFabRequestedByWeb && desiredNavVisible
        updateSwipeRefreshForUrl(url)

        if (chromeChanged) {
            ViewCompat.requestApplyInsets(binding.rootContainer)
        }

        QoneConfig.inferTabFromUrl(url)?.let { syncBottomNavSelection(it) }
    }

    private fun syncBottomNavSelection(tab: String) {
        val clean = tab.lowercase().trim()
        val itemId = when (clean) {
            "today" -> R.id.nav_today
            "inbox" -> R.id.nav_inbox
            "work" -> R.id.nav_work
            "browser" -> R.id.nav_browser
            "settings" -> R.id.nav_settings
            else -> return
        }
        currentActiveTab = clean
        if (binding.bottomNav.selectedItemId != itemId) {
            suppressBottomNavListener = true
            binding.bottomNav.selectedItemId = itemId
            suppressBottomNavListener = false
        }
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        val granted = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED
        if (!granted && !prefs.hasRequestedNotificationPermission) {
            prefs.hasRequestedNotificationPermission = true
            notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    private fun isNetworkAvailable(): Boolean {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val network = cm.activeNetwork ?: return false
        val capabilities = cm.getNetworkCapabilities(network) ?: return false
        return capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
            capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
    }

    private fun registerNetworkObserver() {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                runOnUiThread {
                    if (binding.offlineOverlay.isVisible) {
                        showOfflineOverlay(false)
                        binding.qoneWebView.loadUrl(lastLoadedUrl.ifBlank { QoneConfig.TODAY_URL })
                    }
                }
            }
        }
        networkCallback = callback
        runCatching { cm.registerDefaultNetworkCallback(callback) }
    }

    private fun unregisterNetworkObserver() {
        val callback = networkCallback ?: return
        networkCallback = null
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        runCatching { cm.unregisterNetworkCallback(callback) }
    }

    private fun launchVoiceInput() {
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(
                RecognizerIntent.EXTRA_LANGUAGE_MODEL,
                RecognizerIntent.LANGUAGE_MODEL_FREE_FORM
            )
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault())
            putExtra(RecognizerIntent.EXTRA_PROMPT, getString(R.string.voice_prompt))
        }
        if (intent.resolveActivity(packageManager) != null) {
            suppressNextResumeLock = true
            voiceRecognizerLauncher.launch(intent)
        } else {
            Snackbar.make(
                binding.rootContainer,
                getString(R.string.voice_unavailable),
                Snackbar.LENGTH_SHORT
            ).setAnchorView(binding.bottomNav).show()
        }
    }

    // --- QoneJsBridge.HostCallbacks ---

    override fun onTriggerVoiceInput() {
        runOnUiThread {
            launchVoiceInput()
        }
    }

    override fun onSetVoiceFabVisible(visible: Boolean) {
        runOnUiThread {
            isVoiceFabRequestedByWeb = visible
            val hideChrome = QoneConfig.shouldHideChromeForUrl(binding.qoneWebView.url ?: lastLoadedUrl)
            binding.voiceFab.isVisible = isVoiceFabRequestedByWeb && !hideChrome && !isKeyboardCurrentlyVisible
        }
    }

    override fun onSetBiometricLock(enabled: Boolean): Boolean {
        if (enabled && !biometricLockManager.canAuthenticate()) {
            runOnUiThread {
                Toast.makeText(
                    this,
                    getString(R.string.biometric_not_enrolled),
                    Toast.LENGTH_LONG
                ).show()
            }
            return false
        }
        prefs.isBiometricLockEnabled = enabled
        if (!enabled) {
            runOnUiThread { unlockApp() }
        }
        return true
    }

    override fun onIsBiometricLockEnabled(): Boolean {
        return prefs.isBiometricLockEnabled
    }

    private fun isTodayWorkspaceUrl(url: String?): Boolean {
        if (url.isNullOrBlank()) return false
        val uri = runCatching { Uri.parse(url) }.getOrNull() ?: return false
        if (uri.host?.lowercase() != QoneConfig.HOST) return false
        val path = uri.path?.lowercase().orEmpty()
        return path == "/today" || path.startsWith("/today/")
    }

    private fun maybeRegisterAndroidDevice() {
        if (hasRegisteredDeviceThisLaunch) return

        val cookieHeader = runCatching {
            val cm = CookieManager.getInstance()
            cm.getCookie(QoneConfig.BASE_URL) ?: cm.getCookie(QoneConfig.TODAY_URL)
        }.getOrNull().orEmpty()

        val hasValidSession = cookieHeader.split(";")
            .map { it.trim() }
            .any { pair ->
                pair.startsWith("${QoneConfig.SESSION_COOKIE_NAME}=") &&
                    pair.substringAfter("=").isNotBlank()
            }
        if (!hasValidSession) return
        if (!isDeviceRegistrationInFlight.compareAndSet(false, true)) return

        val deviceName = buildDeviceDisplayName()
        val appVersion = BuildConfig.VERSION_NAME

        Thread {
            var connection: HttpURLConnection? = null
            try {
                val payload = JSONObject()
                    .put("platform", "android")
                    .put("deviceName", deviceName)
                    .put("appVersion", appVersion)
                    .toString()
                    .toByteArray(Charsets.UTF_8)

                val endpoint = URL(MOBILE_REGISTER_API_URL)
                connection = (endpoint.openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 10_000
                    readTimeout = 10_000
                    doOutput = true
                    useCaches = false
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                    setRequestProperty("Accept", "application/json")
                    setRequestProperty("Cookie", cookieHeader)
                    setRequestProperty("User-Agent", QoneConfig.USER_AGENT_TAG)
                    setRequestProperty("X-Qone-Client", "android")
                    setRequestProperty("X-Qone-App-Version", appVersion)
                }

                connection.outputStream.use { it.write(payload) }
                if (connection.responseCode in 200..299) {
                    hasRegisteredDeviceThisLaunch = true
                }
            } catch (_: Exception) {
                // Lightweight best-effort registration; retry on next /today load if needed
            } finally {
                connection?.disconnect()
                isDeviceRegistrationInFlight.set(false)
            }
        }.apply {
            isDaemon = true
            name = "qone-device-register"
            start()
        }
    }

    private fun buildDeviceDisplayName(): String {
        val manufacturer = Build.MANUFACTURER?.trim().orEmpty()
        val model = Build.MODEL?.trim().orEmpty()
        val raw = when {
            manufacturer.isNotEmpty() && model.isNotEmpty() -> {
                if (model.startsWith(manufacturer, ignoreCase = true)) {
                    model
                } else {
                    "$manufacturer $model"
                }
            }
            model.isNotEmpty() -> model
            manufacturer.isNotEmpty() -> manufacturer
            else -> "Android Device"
        }
        return raw.trim().take(100)
    }

    private fun handleNotificationDeepLinkIntent(intent: Intent?): Boolean {
        if (intent == null) return false

        val notifId = intent.getIntExtra(NotificationHelper.EXTRA_NOTIFICATION_ID, -1)
        if (notifId > 0) {
            runCatching { NotificationManagerCompat.from(this).cancel(notifId) }
            intent.removeExtra(NotificationHelper.EXTRA_NOTIFICATION_ID)
        }

        val deepLinkUrl = intent.getStringExtra(NotificationHelper.EXTRA_DEEP_LINK_URL)?.trim().orEmpty()
        val fallbackWebUrl = intent.getStringExtra(NotificationHelper.EXTRA_FALLBACK_WEB_URL)?.trim().orEmpty()
        if (deepLinkUrl.isEmpty() && fallbackWebUrl.isEmpty()) return false

        intent.removeExtra(NotificationHelper.EXTRA_DEEP_LINK_URL)
        intent.removeExtra(NotificationHelper.EXTRA_FALLBACK_WEB_URL)

        if (isAppLocked) {
            pendingExternalDeepLink = deepLinkUrl to fallbackWebUrl
            return true
        }

        binding.root.post {
            dispatchNotificationDeepLink(deepLinkUrl, fallbackWebUrl)
        }
        return true
    }

    private fun dispatchNotificationDeepLink(deepLinkUrl: String, fallbackWebUrl: String) {
        if (deepLinkUrl.isNotEmpty() && isInternalQoneDeepLink(deepLinkUrl)) {
            val resolved = QoneConfig.resolveDeepLinkUri(runCatching { Uri.parse(deepLinkUrl) }.getOrNull())
            if (!resolved.isNullOrBlank()) {
                loadUrlSafely(resolved)
                return
            }
        }
        openAppDeepLinkSafely(deepLinkUrl, fallbackWebUrl)
    }

    private fun isInternalQoneDeepLink(rawUrl: String): Boolean {
        val uri = runCatching { Uri.parse(rawUrl.trim()) }.getOrNull() ?: return false
        val scheme = uri.scheme?.lowercase()?.trim().orEmpty()
        if (scheme == QoneConfig.CUSTOM_SCHEME) return true
        return scheme == "https" && uri.host?.lowercase() == QoneConfig.HOST
    }

    private fun isAllowedDeepLinkScheme(rawUrl: String): Boolean {
        val uri = runCatching { Uri.parse(rawUrl.trim()) }.getOrNull() ?: return false
        val scheme = uri.scheme?.lowercase()?.trim().orEmpty()
        if (scheme.isEmpty() || scheme == "intent") return false
        return scheme in ALLOWED_DEEP_LINK_SCHEMES
    }

    private fun isAllowedFallbackWebUrl(rawUrl: String): Boolean {
        val uri = runCatching { Uri.parse(rawUrl.trim()) }.getOrNull() ?: return false
        val scheme = uri.scheme?.lowercase()?.trim().orEmpty()
        return scheme == "https" || scheme == "http"
    }

    private fun openAppDeepLinkSafely(deepLinkUrl: String, fallbackWebUrl: String) {
        val cleanDeepLink = deepLinkUrl.trim()
        val cleanFallback = fallbackWebUrl.trim()

        if (cleanDeepLink.isEmpty()) {
            if (isAllowedFallbackWebUrl(cleanFallback)) {
                suppressNextResumeLock = true
                CustomTabHelper.openUrl(this, cleanFallback)
            }
            return
        }

        if (!isAllowedDeepLinkScheme(cleanDeepLink)) {
            return
        }

        val uri = runCatching { Uri.parse(cleanDeepLink) }.getOrNull() ?: return
        val scheme = uri.scheme?.lowercase()?.trim().orEmpty()
        val viewIntent = Intent(Intent.ACTION_VIEW, uri).apply {
            if ((scheme == "https" || scheme == "http") &&
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
            ) {
                addFlags(Intent.FLAG_ACTIVITY_REQUIRE_NON_BROWSER)
            }
        }

        suppressNextResumeLock = true
        try {
            startActivity(viewIntent)
        } catch (_: ActivityNotFoundException) {
            val fallbackTarget = when {
                isAllowedFallbackWebUrl(cleanFallback) -> cleanFallback
                scheme == "https" || scheme == "http" -> cleanDeepLink
                else -> ""
            }
            if (fallbackTarget.isNotEmpty()) {
                CustomTabHelper.openUrl(this, fallbackTarget)
            } else {
                suppressNextResumeLock = false
            }
        } catch (_: SecurityException) {
            val fallbackTarget = when {
                isAllowedFallbackWebUrl(cleanFallback) -> cleanFallback
                scheme == "https" || scheme == "http" -> cleanDeepLink
                else -> ""
            }
            if (fallbackTarget.isNotEmpty()) {
                CustomTabHelper.openUrl(this, fallbackTarget)
            } else {
                suppressNextResumeLock = false
            }
        }
    }

    override fun onOpenExternalUrl(url: String) {
        runOnUiThread {
            CustomTabHelper.openUrl(this, url)
        }
    }

    override fun onOpenAppDeepLink(deepLinkUrl: String, fallbackWebUrl: String) {
        runOnUiThread {
            openAppDeepLinkSafely(deepLinkUrl, fallbackWebUrl)
        }
    }

    override fun onShareText(title: String, text: String) {
        runOnUiThread {
            suppressNextResumeLock = true
            val shareIntent = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                if (title.isNotBlank()) putExtra(Intent.EXTRA_SUBJECT, title)
                putExtra(Intent.EXTRA_TEXT, text)
            }
            startActivity(Intent.createChooser(shareIntent, getString(R.string.share_chooser_title)))
        }
    }

    override fun onVibrateLight() {
        runOnUiThread {
            val didHaptic = binding.root.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
            if (!didHaptic) {
                runCatching {
                    val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        val vm = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager
                        vm.defaultVibrator
                    } else {
                        @Suppress("DEPRECATION")
                        getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
                    }
                    if (vibrator.hasVibrator()) {
                        val effect = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                            VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK)
                        } else {
                            VibrationEffect.createOneShot(18L, VibrationEffect.DEFAULT_AMPLITUDE)
                        }
                        vibrator.vibrate(effect)
                    }
                }
            }
        }
    }

    override fun onSyncNotificationsNow() {
        QoneNotificationWorker.triggerImmediateSync(this)
    }

    override fun onWebTabChanged(tab: String) {
        runOnUiThread {
            syncBottomNavSelection(tab)
        }
    }

    override fun onGetPendingSharedFileInfo(): String {
        return pendingSharedFileJson
    }

    override fun onRefreshLocation() {
        runOnUiThread {
            if (LocationSyncHelper.hasLocationPermission(this)) {
                syncLocationAndNotifyWeb(force = true)
            } else {
                prefs.hasRequestedLocationPermission = true
                suppressNextResumeLock = true
                locationPermissionLauncher.launch(
                    arrayOf(
                        Manifest.permission.ACCESS_FINE_LOCATION,
                        Manifest.permission.ACCESS_COARSE_LOCATION
                    )
                )
            }
        }
    }

    override fun onIsAutopilotFlavor(): Boolean {
        return AutopilotBridgeImpl.isAutopilotFlavor()
    }

    override fun onIsAutopilotEnabled(): Boolean {
        return AutopilotBridgeImpl.isAccessibilityEnabled(this)
    }

    override fun onOpenAccessibilitySettings() {
        runOnUiThread {
            suppressNextResumeLock = true
            AutopilotBridgeImpl.openAccessibilitySettings(this)
        }
    }

    override fun onTriggerAutopilotPollNow() {
        AutopilotBridgeImpl.triggerPollNow(this)
    }

    private fun hasValidQoneSessionCookie(): Boolean {
        val cookieHeader = runCatching {
            val cm = CookieManager.getInstance()
            cm.getCookie(QoneConfig.BASE_URL) ?: cm.getCookie(QoneConfig.TODAY_URL)
        }.getOrNull().orEmpty()

        return cookieHeader.split(";")
            .map { it.trim() }
            .any { pair ->
                pair.startsWith("${QoneConfig.SESSION_COOKIE_NAME}=") &&
                    pair.substringAfter("=").isNotBlank()
            }
    }

    private fun maybeSyncLocationOnTodayLoad() {
        if (!hasValidQoneSessionCookie()) return

        if (LocationSyncHelper.hasLocationPermission(this)) {
            syncLocationAndNotifyWeb(force = false)
        } else if (!prefs.hasRequestedLocationPermission) {
            prefs.hasRequestedLocationPermission = true
            suppressNextResumeLock = true
            locationPermissionLauncher.launch(
                arrayOf(
                    Manifest.permission.ACCESS_FINE_LOCATION,
                    Manifest.permission.ACCESS_COARSE_LOCATION
                )
            )
        }
    }

    private fun syncLocationAndNotifyWeb(force: Boolean) {
        LocationSyncHelper.syncLocation(this, force = force) { uploaded, payload ->
            if (uploaded && payload != null) {
                runOnUiThread {
                    if (!isFinishing && !isDestroyed) {
                        val js = """
                            (function() {
                              try {
                                window.dispatchEvent(new CustomEvent('qone:location-updated', {
                                  detail: $payload
                                }));
                              } catch (e) {}
                            })();
                        """.trimIndent()
                        binding.qoneWebView.evaluateJavascript(js, null)
                    }
                }
            }
        }
    }

    private fun maybeNudgeAutopilotPoll() {
        if (AutopilotBridgeImpl.isAutopilotFlavor() &&
            AutopilotBridgeImpl.isAccessibilityEnabled(this) &&
            hasValidQoneSessionCookie()
        ) {
            AutopilotBridgeImpl.triggerPollNow(this)
        }
    }

    private fun maybeShowAutopilotOnboardingSnackbar() {
        if (isFinishing || isDestroyed || isAppLocked) return
        if (hasShownAutopilotSnackbarThisSession) return
        if (!AutopilotBridgeImpl.isAutopilotFlavor()) return
        if (AutopilotBridgeImpl.isAccessibilityEnabled(this)) return
        if (prefs.hasDismissedAutopilotPrompt) return

        hasShownAutopilotSnackbarThisSession = true

        val snackbar = Snackbar.make(
            binding.rootContainer,
            "Enable Qone Phone Autopilot in Accessibility to control AbhiBus, Zomato & Swiggy hands-free",
            Snackbar.LENGTH_INDEFINITE
        ).setAction("Enable") {
            prefs.hasDismissedAutopilotPrompt = true
            suppressNextResumeLock = true
            AutopilotBridgeImpl.openAccessibilitySettings(this)
        }.addCallback(object : Snackbar.Callback() {
            override fun onDismissed(transientBottomBar: Snackbar?, event: Int) {
                if (event == DISMISS_EVENT_SWIPE || event == DISMISS_EVENT_ACTION) {
                    prefs.hasDismissedAutopilotPrompt = true
                }
            }
        })

        if (binding.bottomNav.isVisible) {
            snackbar.setAnchorView(binding.bottomNav)
        }
        snackbar.show()
    }

    private data class SharedFileInfo(
        val displayName: String,
        val mimeType: String,
        val sizeBytes: Long,
        val cachedPath: String
    ) {
        fun toJsonString(): String {
            return JSONObject()
                .put("name", displayName)
                .put("mimeType", mimeType)
                .put("sizeBytes", sizeBytes)
                .put("cachedPath", cachedPath)
                .toString()
        }
    }

    companion object {
        private const val JS_BRIDGE_NAME = "QoneAndroid"
        private const val MOBILE_REGISTER_API_URL = "${QoneConfig.BASE_URL}/api/mobile/register"

        private val ALLOWED_DEEP_LINK_SCHEMES = setOf(
            "redbus",
            "swiggy",
            "zomato",
            "blinkit",
            "uber",
            "geo",
            "tel",
            "upi",
            "https",
            "http"
        )

        private val ALLOWED_WEBVIEW_NATIVE_SCHEMES = ALLOWED_DEEP_LINK_SCHEMES + setOf(
            "mailto",
            "whatsapp"
        )
    }
}
