package ai.quantumweave.qone.autopilot

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.annotation.SuppressLint
import android.app.KeyguardManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Path
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import android.webkit.CookieManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import ai.quantumweave.qone.BuildConfig
import ai.quantumweave.qone.MainActivity
import ai.quantumweave.qone.NotificationHelper
import ai.quantumweave.qone.QoneConfig
import ai.quantumweave.qone.R
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.lang.ref.WeakReference
import java.net.HttpURLConnection
import java.net.URL
import java.util.Collections
import java.util.IdentityHashMap
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Personal-edition on-device AI Phone Autopilot AccessibilityService.
 * Polls Qone for queued PhoneAutomationJobs, reads visible non-password UI nodes,
 * asks Qone for the next UI step, and executes native clicks, taps, typing, scrolls,
 * and global back actions — always halting cleanly on STOP or payment/OTP handoff.
 */
class QoneAccessibilityAgentService : AccessibilityService() {

    private var serviceScope: CoroutineScope? = null
    private val wakePollChannel = Channel<Unit>(Channel.CONFLATED)
    private val stopRequested = AtomicBoolean(false)

    @Volatile
    private var activeJobId: String? = null

    @Volatile
    private var activeJobAppLabel: String = ""

    @Volatile
    private var lastObservedPackage: String = ""

    @Volatile
    private var lastObservedActivity: String = ""

    private val completedOrCancelledJobIds = Collections.synchronizedSet(LinkedHashSet<String>())

    override fun onServiceConnected() {
        super.onServiceConnected()
        instanceRef = WeakReference(this)
        serviceRunning.set(true)
        ensureAutopilotNotificationChannel(this)

        serviceScope?.cancel()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        serviceScope = scope
        scope.launch {
            runPollingLoop()
        }
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event?.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
            val pkg = event.packageName?.toString()?.trim().orEmpty()
            val cls = event.className?.toString()?.trim().orEmpty()
            if (pkg.isNotEmpty()) {
                lastObservedPackage = pkg
                if (cls.isNotEmpty()) {
                    lastObservedActivity = cls
                }
            }
        }
    }

    override fun onInterrupt() {
        stopRequested.set(true)
    }

    override fun onUnbind(intent: Intent?): Boolean {
        teardownService()
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        teardownService()
        super.onDestroy()
    }

    private fun teardownService() {
        stopRequested.set(true)
        serviceRunning.set(false)
        if (instanceRef?.get() === this) {
            instanceRef = null
        }
        cancelOngoingNotification(this)
        serviceScope?.cancel()
        serviceScope = null
    }

    private fun wakePoller() {
        wakePollChannel.trySend(Unit)
    }

    private fun handleStopSignal(targetJobId: String?) {
        val current = activeJobId
        if (targetJobId.isNullOrBlank() || targetJobId == current) {
            stopRequested.set(true)
            cancelOngoingNotification(this)
            vibrateGently(doublePulse = false)
        }
    }

    private suspend fun runPollingLoop() {
        while (serviceScope?.isActive == true) {
            val unlocked = isDeviceUnlocked()
            val cookieHeader = readSessionCookies()

            if (unlocked && !cookieHeader.isNullOrBlank()) {
                val job = pollForQueuedJob(cookieHeader)
                if (job != null && !completedOrCancelledJobIds.contains(job.id)) {
                    runAutomationJob(job, cookieHeader)
                    continue
                }
            }

            val waitMs = if (unlocked && !cookieHeader.isNullOrBlank()) {
                POLL_INTERVAL_ACTIVE_MS
            } else {
                POLL_INTERVAL_IDLE_MS
            }
            withTimeoutOrNull(waitMs) {
                wakePollChannel.receive()
            }
        }
    }

    private fun isDeviceUnlocked(): Boolean {
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
        val km = getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
        val interactive = pm?.isInteractive ?: true
        val locked = km?.isKeyguardLocked ?: false
        return interactive && !locked
    }

    private suspend fun runAutomationJob(job: PhoneAutomationJobPayload, cookieHeader: String) {
        activeJobId = job.id
        activeJobAppLabel = job.app.ifBlank { job.targetPackage }
        stopRequested.set(false)

        showOngoingNotification(
            jobId = job.id,
            detailText = "Opening $activeJobAppLabel: ${job.goal.take(90)}"
        )

        var terminalPosted = false
        try {
            val launched = launchTargetApp(job.targetPackage)
            if (!launched) {
                val errMsg = "Could not launch ${job.targetPackage}. Please ensure the app is installed."
                postCancelToServer(job.id, errMsg, cookieHeader)
                finishWithStatusNotification(
                    title = "Qone Autopilot Could Not Start",
                    body = errMsg,
                    doublePulse = false
                )
                terminalPosted = true
                return
            }

            // Wait 2500ms for target app to render initial screen (interruptible by STOP)
            if (!delayInterruptible(APP_LAUNCH_SETTLE_MS)) {
                terminalPosted = true
                return
            }

            val maxSteps = job.maxSteps.coerceIn(1, MAX_ALLOWED_STEPS)
            for (step in 1..maxSteps) {
                if (stopRequested.get() || serviceScope?.isActive != true) {
                    terminalPosted = true
                    break
                }

                val snapshot = withContext(Dispatchers.Main) {
                    captureUiTreeSnapshot()
                }

                try {
                    val decision = postStepToServer(
                        jobId = job.id,
                        step = step,
                        packageName = snapshot.packageName.ifBlank { job.targetPackage },
                        uiTree = snapshot.uiTreeJson,
                        cookieHeader = cookieHeader
                    )

                    if (stopRequested.get() || serviceScope?.isActive != true) {
                        terminalPosted = true
                        break
                    }

                    if (decision == null) {
                        if (!delayInterruptible(STEP_ERROR_RETRY_DELAY_MS)) {
                            terminalPosted = true
                            break
                        }
                        continue
                    }

                    val note = decision.summary.ifBlank { decision.reason }
                    if (note.isNotBlank()) {
                        showOngoingNotification(
                            jobId = job.id,
                            detailText = "Step $step/$maxSteps: ${note.take(100)}"
                        )
                    }

                    when (decision.action) {
                        "click", "tap_node" -> {
                            executeClickAction(snapshot, decision)
                            if (!delayInterruptible(POST_ACTION_DELAY_MS)) {
                                terminalPosted = true
                                break
                            }
                        }
                        "tap", "tap_xy" -> {
                            executeTapAction(snapshot, decision)
                            if (!delayInterruptible(POST_ACTION_DELAY_MS)) {
                                terminalPosted = true
                                break
                            }
                        }
                        "type", "input", "set_text" -> {
                            executeTypeAction(snapshot, decision)
                            if (!delayInterruptible(POST_TYPE_DELAY_MS)) {
                                terminalPosted = true
                                break
                            }
                        }
                        "scroll", "swipe" -> {
                            executeScrollAction(decision.direction)
                            if (!delayInterruptible(POST_SCROLL_DELAY_MS)) {
                                terminalPosted = true
                                break
                            }
                        }
                        "back" -> {
                            withContext(Dispatchers.Main) {
                                performGlobalAction(GLOBAL_ACTION_BACK)
                            }
                            if (!delayInterruptible(POST_ACTION_DELAY_MS)) {
                                terminalPosted = true
                                break
                            }
                        }
                        "home" -> {
                            withContext(Dispatchers.Main) {
                                performGlobalAction(GLOBAL_ACTION_HOME)
                            }
                            if (!delayInterruptible(POST_ACTION_DELAY_MS)) {
                                terminalPosted = true
                                break
                            }
                        }
                        "wait" -> {
                            val waitMs = decision.waitMs.coerceIn(500L, 5_000L)
                            if (!delayInterruptible(waitMs)) {
                                terminalPosted = true
                                break
                            }
                        }
                        "await_user_payment", "awaiting_payment", "payment", "handoff" -> {
                            val msg = note.ifBlank {
                                "Qone paused at checkout in $activeJobAppLabel. Review and confirm payment on your screen."
                            }
                            finishWithStatusNotification(
                                title = "Ready for Payment Confirmation",
                                body = msg,
                                doublePulse = true
                            )
                            terminalPosted = true
                            break
                        }
                        "done", "complete", "completed" -> {
                            val msg = note.ifBlank {
                                "Finished $activeJobAppLabel automation task."
                            }
                            finishWithStatusNotification(
                                title = "Qone Autopilot Complete",
                                body = msg,
                                doublePulse = false
                            )
                            terminalPosted = true
                            break
                        }
                        "fail", "failed", "error" -> {
                            val msg = note.ifBlank {
                                "Qone Autopilot stopped: could not complete $activeJobAppLabel task."
                            }
                            finishWithStatusNotification(
                                title = "Qone Autopilot Stopped",
                                body = msg,
                                doublePulse = false
                            )
                            terminalPosted = true
                            break
                        }
                        "stop", "cancel", "cancelled" -> {
                            val msg = note.ifBlank { "Qone Autopilot stopped." }
                            finishWithStatusNotification(
                                title = "Qone Autopilot Stopped",
                                body = msg,
                                doublePulse = false
                            )
                            terminalPosted = true
                            break
                        }
                        else -> {
                            if (!delayInterruptible(POST_ACTION_DELAY_MS)) {
                                terminalPosted = true
                                break
                            }
                        }
                    }
                } finally {
                    snapshot.releaseLegacyNodes()
                }
            }

            if (!terminalPosted && !stopRequested.get()) {
                postCancelToServer(job.id, "Reached max steps on device", cookieHeader)
                finishWithStatusNotification(
                    title = "Qone Autopilot Paused",
                    body = "Reached max steps in $activeJobAppLabel. Please take over on screen.",
                    doublePulse = false
                )
            }
        } catch (_: Exception) {
            if (!terminalPosted && !stopRequested.get()) {
                postCancelToServer(job.id, "Interrupted on device", cookieHeader)
                finishWithStatusNotification(
                    title = "Qone Autopilot Stopped",
                    body = "Interrupted while controlling $activeJobAppLabel.",
                    doublePulse = false
                )
            }
        } finally {
            rememberFinishedJobId(job.id)
            cancelOngoingNotification(this)
            activeJobId = null
            activeJobAppLabel = ""
        }
    }

    private fun rememberFinishedJobId(jobId: String) {
        synchronized(completedOrCancelledJobIds) {
            completedOrCancelledJobIds.add(jobId)
            while (completedOrCancelledJobIds.size > 50) {
                val first = completedOrCancelledJobIds.firstOrNull() ?: break
                completedOrCancelledJobIds.remove(first)
            }
        }
    }

    private suspend fun delayInterruptible(totalMs: Long): Boolean {
        var remaining = totalMs
        while (remaining > 0L) {
            if (stopRequested.get() || serviceScope?.isActive != true) return false
            val slice = minOf(remaining, 250L)
            delay(slice)
            remaining -= slice
        }
        return !stopRequested.get() && serviceScope?.isActive == true
    }

    private fun launchTargetApp(targetPackage: String): Boolean {
        return runCatching {
            val launchIntent = packageManager.getLaunchIntentForPackage(targetPackage)
                ?: return false
            launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            startActivity(launchIntent)
            true
        }.getOrDefault(false)
    }

    private fun captureUiTreeSnapshot(): UiTreeSnapshot {
        val root = resolveActiveRootNode()
        val packageName = root?.packageName?.toString()?.trim().orEmpty()
        val capturedNodes = mutableListOf<CapturedUiNode>()
        val allTouchedNodes = mutableListOf<AccessibilityNodeInfo>()
        val jsonArray = JSONArray()

        if (root != null) {
            allTouchedNodes.add(root)
            walkNodeTree(
                node = root,
                depth = 0,
                capturedNodes = capturedNodes,
                allTouchedNodes = allTouchedNodes,
                jsonArray = jsonArray
            )
        }

        return UiTreeSnapshot(
            packageName = packageName,
            nodes = capturedNodes,
            allTouchedNodes = allTouchedNodes,
            uiTreeJson = jsonArray
        )
    }

    private fun resolveActiveRootNode(): AccessibilityNodeInfo? {
        val active = runCatching { rootInActiveWindow }.getOrNull()
        if (active != null) return active

        val allWindows = runCatching { windows }.getOrNull() ?: return null
        val appWindow = allWindows
            .filter { it.type == AccessibilityWindowInfo.TYPE_APPLICATION && it.isActive }
            .firstOrNull()
            ?: allWindows.firstOrNull { it.type == AccessibilityWindowInfo.TYPE_APPLICATION }
        return runCatching { appWindow?.root }.getOrNull()
    }

    private fun walkNodeTree(
        node: AccessibilityNodeInfo,
        depth: Int,
        capturedNodes: MutableList<CapturedUiNode>,
        allTouchedNodes: MutableList<AccessibilityNodeInfo>,
        jsonArray: JSONArray
    ) {
        if (capturedNodes.size >= MAX_UI_NODES || depth > MAX_TREE_DEPTH) return

        // Hard security invariant: NEVER read or expose password input fields!
        if (node.isPassword) return

        val visible = runCatching { node.isVisibleToUser }.getOrDefault(true)
        if (!visible) return

        val bounds = Rect()
        node.getBoundsInScreen(bounds)
        val hasValidBounds = bounds.width() > 0 && bounds.height() > 0

        val text = if (!node.isPassword) {
            node.text?.toString()?.trim()?.take(160).orEmpty()
        } else {
            ""
        }
        val contentDesc = if (!node.isPassword) {
            node.contentDescription?.toString()?.trim()?.take(160).orEmpty()
        } else {
            ""
        }
        val className = node.className?.toString()?.trim().orEmpty()
        val viewId = node.viewIdResourceName?.trim().orEmpty()
        val clickable = node.isClickable
        val editable = node.isEditable
        val scrollable = node.isScrollable

        val isMeaningful = hasValidBounds && (
            text.isNotEmpty() ||
                contentDesc.isNotEmpty() ||
                clickable ||
                editable ||
                scrollable
            )

        if (isMeaningful && capturedNodes.size < MAX_UI_NODES) {
            val index = capturedNodes.size
            capturedNodes.add(
                CapturedUiNode(
                    index = index,
                    node = node,
                    bounds = Rect(bounds),
                    clickable = clickable,
                    editable = editable
                )
            )
            val boundsJson = JSONObject()
                .put("left", bounds.left)
                .put("top", bounds.top)
                .put("right", bounds.right)
                .put("bottom", bounds.bottom)

            val nodeJson = JSONObject()
                .put("index", index)
                .put("className", className)
                .put("text", text)
                .put("contentDesc", contentDesc)
                .put("viewId", viewId)
                .put("clickable", clickable)
                .put("editable", editable)
                .put("scrollable", scrollable)
                .put("bounds", boundsJson)

            jsonArray.put(nodeJson)
        }

        val childCount = node.childCount
        for (i in 0 until childCount) {
            if (capturedNodes.size >= MAX_UI_NODES) break
            val child = runCatching { node.getChild(i) }.getOrNull() ?: continue
            allTouchedNodes.add(child)
            walkNodeTree(
                node = child,
                depth = depth + 1,
                capturedNodes = capturedNodes,
                allTouchedNodes = allTouchedNodes,
                jsonArray = jsonArray
            )
        }
    }

    private suspend fun executeClickAction(snapshot: UiTreeSnapshot, decision: StepDecision) {
        val target = decision.nodeIndex?.let { idx -> snapshot.nodes.getOrNull(idx) }
        if (target == null) {
            if (decision.x != null && decision.y != null) {
                executeTapAction(snapshot, decision)
            }
            return
        }

        val clickedViaNode = withContext(Dispatchers.Main) {
            if (target.node.isPassword) return@withContext false
            var candidate: AccessibilityNodeInfo? = target.node
            var depth = 0
            while (candidate != null && depth <= 4) {
                if (candidate.isClickable) {
                    val ok = runCatching {
                        candidate.performAction(AccessibilityNodeInfo.ACTION_CLICK)
                    }.getOrDefault(false)
                    if (ok) return@withContext true
                }
                candidate = runCatching { candidate.parent }.getOrNull()
                depth++
            }
            runCatching {
                target.node.performAction(AccessibilityNodeInfo.ACTION_CLICK)
            }.getOrDefault(false)
        }

        if (!clickedViaNode) {
            dispatchTapGesture(
                target.bounds.centerX().toFloat(),
                target.bounds.centerY().toFloat()
            )
        }
    }

    private suspend fun executeTapAction(snapshot: UiTreeSnapshot, decision: StepDecision) {
        val metrics = resources.displayMetrics
        val screenW = metrics.widthPixels.coerceAtLeast(1)
        val screenH = metrics.heightPixels.coerceAtLeast(1)

        val (rawX, rawY) = when {
            decision.x != null && decision.y != null -> {
                val xVal = if (decision.x in 0.001f..0.999f && decision.y in 0.001f..0.999f) {
                    decision.x * screenW
                } else {
                    decision.x
                }
                val yVal = if (decision.x in 0.001f..0.999f && decision.y in 0.001f..0.999f) {
                    decision.y * screenH
                } else {
                    decision.y
                }
                xVal to yVal
            }
            decision.nodeIndex != null -> {
                val node = snapshot.nodes.getOrNull(decision.nodeIndex) ?: return
                node.bounds.centerX().toFloat() to node.bounds.centerY().toFloat()
            }
            else -> return
        }

        dispatchTapGesture(rawX, rawY)
    }

    private suspend fun executeTypeAction(snapshot: UiTreeSnapshot, decision: StepDecision) {
        val textToType = decision.text
        val target = decision.nodeIndex?.let { idx -> snapshot.nodes.getOrNull(idx) }
            ?: snapshot.nodes.firstOrNull { it.editable }
            ?: return

        if (target.node.isPassword) return

        val editableNode = withContext(Dispatchers.Main) {
            findEditableNode(target.node, maxDepth = 2) ?: target.node
        }
        if (editableNode.isPassword) return

        val focusedByClick = withContext(Dispatchers.Main) {
            runCatching { editableNode.performAction(AccessibilityNodeInfo.ACTION_CLICK) }
                .getOrDefault(false)
        }
        if (!focusedByClick) {
            dispatchTapGesture(
                target.bounds.centerX().toFloat(),
                target.bounds.centerY().toFloat()
            )
        }
        delay(250L)

        withContext(Dispatchers.Main) {
            runCatching { editableNode.performAction(AccessibilityNodeInfo.ACTION_FOCUS) }
            val args = Bundle().apply {
                putCharSequence(
                    AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,
                    textToType
                )
            }
            runCatching {
                editableNode.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
            }
            if (decision.submit && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                runCatching {
                    editableNode.performAction(
                        AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id
                    )
                }
            }
        }
    }

    private fun findEditableNode(root: AccessibilityNodeInfo, maxDepth: Int): AccessibilityNodeInfo? {
        if (root.isPassword) return null
        if (root.isEditable) return root
        if (maxDepth <= 0) return null
        for (i in 0 until root.childCount) {
            val child = runCatching { root.getChild(i) }.getOrNull() ?: continue
            val match = findEditableNode(child, maxDepth - 1)
            if (match != null) return match
        }
        return null
    }

    private suspend fun executeScrollAction(direction: String) {
        val metrics = resources.displayMetrics
        val w = metrics.widthPixels.coerceAtLeast(1).toFloat()
        val h = metrics.heightPixels.coerceAtLeast(1).toFloat()

        val (startX, startY, endX, endY) = when (direction.lowercase().trim()) {
            "up" -> Quad(w * 0.5f, h * 0.28f, w * 0.5f, h * 0.76f)
            "left" -> Quad(w * 0.80f, h * 0.5f, w * 0.20f, h * 0.5f)
            "right" -> Quad(w * 0.20f, h * 0.5f, w * 0.80f, h * 0.5f)
            else -> Quad(w * 0.5f, h * 0.76f, w * 0.5f, h * 0.26f) // "down"
        }

        dispatchSwipeGesture(startX, startY, endX, endY, SWIPE_DURATION_MS)
    }

    private suspend fun dispatchTapGesture(x: Float, y: Float): Boolean {
        val metrics = resources.displayMetrics
        val clampedX = x.coerceIn(1f, (metrics.widthPixels - 1).coerceAtLeast(1).toFloat())
        val clampedY = y.coerceIn(1f, (metrics.heightPixels - 1).coerceAtLeast(1).toFloat())

        val path = Path().apply {
            moveTo(clampedX, clampedY)
        }
        val stroke = GestureDescription.StrokeDescription(path, 0L, TAP_DURATION_MS)
        val gesture = GestureDescription.Builder().addStroke(stroke).build()
        return dispatchGestureAwait(gesture)
    }

    private suspend fun dispatchSwipeGesture(
        startX: Float,
        startY: Float,
        endX: Float,
        endY: Float,
        durationMs: Long
    ): Boolean {
        val metrics = resources.displayMetrics
        val maxX = (metrics.widthPixels - 1).coerceAtLeast(1).toFloat()
        val maxY = (metrics.heightPixels - 1).coerceAtLeast(1).toFloat()

        val path = Path().apply {
            moveTo(startX.coerceIn(1f, maxX), startY.coerceIn(1f, maxY))
            lineTo(endX.coerceIn(1f, maxX), endY.coerceIn(1f, maxY))
        }
        val stroke = GestureDescription.StrokeDescription(path, 0L, durationMs)
        val gesture = GestureDescription.Builder().addStroke(stroke).build()
        return dispatchGestureAwait(gesture)
    }

    private suspend fun dispatchGestureAwait(gesture: GestureDescription): Boolean {
        val deferred = CompletableDeferred<Boolean>()
        val dispatched = withContext(Dispatchers.Main) {
            runCatching {
                dispatchGesture(
                    gesture,
                    object : GestureResultCallback() {
                        override fun onCompleted(gestureDescription: GestureDescription?) {
                            deferred.complete(true)
                        }

                        override fun onCancelled(gestureDescription: GestureDescription?) {
                            deferred.complete(false)
                        }
                    },
                    null
                )
            }.getOrDefault(false)
        }
        if (!dispatched) return false
        return withTimeoutOrNull(2_500L) { deferred.await() } ?: false
    }

    private fun pollForQueuedJob(cookieHeader: String): PhoneAutomationJobPayload? {
        var connection: HttpURLConnection? = null
        return try {
            val endpoint = URL(POLL_API_URL)
            connection = (endpoint.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 10_000
                readTimeout = 10_000
                useCaches = false
                setRequestProperty("Cookie", cookieHeader)
                setRequestProperty("Accept", "application/json")
                setRequestProperty("User-Agent", QoneConfig.USER_AGENT_TAG)
                setRequestProperty("X-Qone-Client", "android-autopilot")
                setRequestProperty("X-Qone-App-Version", BuildConfig.VERSION_NAME)
            }
            if (connection.responseCode !in 200..299) return null

            val body = BufferedReader(InputStreamReader(connection.inputStream, Charsets.UTF_8))
                .use { it.readText() }
                .trim()
            if (body.isEmpty()) return null

            val root = JSONObject(body)
            val jobObj = root.optJSONObject("job")
                ?: root.optJSONArray("jobs")?.optJSONObject(0)
                ?: if (root.has("targetPackage") && root.has("id")) root else null
                ?: return null

            val id = jobObj.optString("id").trim()
            val targetPackage = jobObj.optString("targetPackage").trim()
            if (id.isEmpty() || targetPackage.isEmpty()) return null

            val app = jobObj.optString("app").trim()
            val goal = jobObj.optString("goal").trim()
            val maxSteps = jobObj.optInt("maxSteps", DEFAULT_MAX_STEPS).coerceIn(1, MAX_ALLOWED_STEPS)

            PhoneAutomationJobPayload(
                id = id,
                app = app,
                targetPackage = targetPackage,
                goal = goal,
                maxSteps = maxSteps
            )
        } catch (_: Exception) {
            null
        } finally {
            connection?.disconnect()
        }
    }

    private fun postStepToServer(
        jobId: String,
        step: Int,
        packageName: String,
        uiTree: JSONArray,
        cookieHeader: String
    ): StepDecision? {
        var connection: HttpURLConnection? = null
        return try {
            val metrics = resources.displayMetrics
            val bodyObj = JSONObject()
                .put("jobId", jobId)
                .put("step", step)
                .put("packageName", packageName)
                .put("screenWidth", metrics.widthPixels)
                .put("screenHeight", metrics.heightPixels)
                .put("uiTree", uiTree)
            val activityName = lastObservedActivity
            if (activityName.isNotBlank() && lastObservedPackage == packageName) {
                bodyObj.put("activityName", activityName)
            }
            val bodyJson = bodyObj.toString().toByteArray(Charsets.UTF_8)

            val endpoint = URL(STEP_API_URL)
            connection = (endpoint.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 20_000
                readTimeout = 30_000
                doOutput = true
                useCaches = false
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                setRequestProperty("Accept", "application/json")
                setRequestProperty("Cookie", cookieHeader)
                setRequestProperty("User-Agent", QoneConfig.USER_AGENT_TAG)
                setRequestProperty("X-Qone-Client", "android-autopilot")
                setRequestProperty("X-Qone-App-Version", BuildConfig.VERSION_NAME)
            }
            connection.outputStream.use { it.write(bodyJson) }

            val status = connection.responseCode
            if (status == HttpURLConnection.HTTP_NOT_FOUND ||
                status == HttpURLConnection.HTTP_CONFLICT ||
                status == HttpURLConnection.HTTP_GONE
            ) {
                return StepDecision(action = "stop", reason = "Automation job ended on server.")
            }
            if (status !in 200..299) return null

            val raw = BufferedReader(InputStreamReader(connection.inputStream, Charsets.UTF_8))
                .use { it.readText() }
                .trim()
            if (raw.isEmpty()) return null

            parseStepDecision(JSONObject(raw))
        } catch (_: Exception) {
            null
        } finally {
            connection?.disconnect()
        }
    }

    private fun parseStepDecision(root: JSONObject): StepDecision {
        if (root.optBoolean("cancelled", false) ||
            root.optString("status").equals("cancelled", ignoreCase = true)
        ) {
            return StepDecision(
                action = "stop",
                reason = root.optString("reason").ifBlank { "Job cancelled." }
            )
        }

        val obj = root.optJSONObject("decision")
            ?: root.optJSONObject("nextAction")
            ?: root.optJSONObject("stepDecision")
            ?: root

        val action = obj.optString("action")
            .ifBlank { obj.optString("type") }
            .ifBlank { root.optString("action") }
            .lowercase()
            .trim()

        val nodeIndex = optNullableInt(obj, "nodeIndex")
            ?: optNullableInt(obj, "index")
            ?: optNullableInt(obj, "node_index")
            ?: optNullableInt(obj, "targetIndex")

        val x = optNullableFloat(obj, "x")
        val y = optNullableFloat(obj, "y")

        val text = obj.optString("text")
            .ifBlank { obj.optString("value") }
            .ifBlank { obj.optString("inputText") }

        val direction = obj.optString("direction").ifBlank { "down" }
        val reason = obj.optString("reason")
            .ifBlank { obj.optString("note") }
            .ifBlank { obj.optString("message") }
            .ifBlank { root.optString("reason") }
            .ifBlank { root.optString("message") }
            .trim()
        val summary = obj.optString("summary")
            .ifBlank { root.optString("summary") }
            .ifBlank { root.optString("resultSummary") }
            .trim()

        val submit = obj.optBoolean("submit", false) || obj.optBoolean("pressEnter", false)
        val waitMs = obj.optLong("waitMs", WAIT_ACTION_DELAY_MS)

        return StepDecision(
            action = action.ifBlank { "wait" },
            nodeIndex = nodeIndex,
            x = x,
            y = y,
            text = text,
            direction = direction,
            reason = reason,
            summary = summary,
            submit = submit,
            waitMs = waitMs
        )
    }

    private fun optNullableInt(obj: JSONObject, key: String): Int? {
        if (!obj.has(key) || obj.isNull(key)) return null
        val value = obj.opt(key)
        return when (value) {
            is Number -> value.toInt()
            is String -> value.trim().toIntOrNull()
            else -> null
        }
    }

    private fun optNullableFloat(obj: JSONObject, key: String): Float? {
        if (!obj.has(key) || obj.isNull(key)) return null
        val value = obj.opt(key)
        return when (value) {
            is Number -> value.toFloat()
            is String -> value.trim().toFloatOrNull()
            else -> null
        }
    }

    @SuppressLint("MissingPermission")
    private fun showOngoingNotification(jobId: String, detailText: String) {
        if (!NotificationHelper.canPostNotifications(this)) return
        ensureAutopilotNotificationChannel(this)

        val stopIntent = Intent(this, QoneAutopilotStopReceiver::class.java).apply {
            action = ACTION_STOP_AUTOPILOT
            putExtra(EXTRA_JOB_ID, jobId)
        }
        val stopPendingIntent = PendingIntent.getBroadcast(
            this,
            ONGOING_NOTIFICATION_ID,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification = NotificationCompat.Builder(this, CHANNEL_AUTOPILOT_LIVE)
            .setSmallIcon(R.drawable.ic_stat_qone)
            .setColor(Color.parseColor("#10B981"))
            .setContentTitle("Qone Autopilot Running — Tap STOP to cancel")
            .setContentText(detailText)
            .setStyle(NotificationCompat.BigTextStyle().bigText(detailText))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setContentIntent(stopPendingIntent)
            .addAction(R.drawable.ic_stat_qone, "STOP", stopPendingIntent)
            .build()

        runCatching {
            NotificationManagerCompat.from(this).notify(ONGOING_NOTIFICATION_ID, notification)
        }
    }

    @SuppressLint("MissingPermission")
    private fun finishWithStatusNotification(title: String, body: String, doublePulse: Boolean) {
        cancelOngoingNotification(this)
        vibrateGently(doublePulse = doublePulse)

        if (!NotificationHelper.canPostNotifications(this)) return
        NotificationHelper.createChannels(this)

        val openQoneIntent = Intent(this, MainActivity::class.java).apply {
            action = Intent.ACTION_VIEW
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(QoneConfig.EXTRA_TARGET_URL, QoneConfig.TODAY_URL)
        }
        val contentIntent = PendingIntent.getActivity(
            this,
            STATUS_NOTIFICATION_ID,
            openQoneIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification = NotificationCompat.Builder(this, NotificationHelper.CHANNEL_PHONE_ACTIONS)
            .setSmallIcon(R.drawable.ic_stat_qone)
            .setColor(Color.parseColor("#10B981"))
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(contentIntent)
            .build()

        runCatching {
            NotificationManagerCompat.from(this).notify(STATUS_NOTIFICATION_ID, notification)
        }
    }

    private fun vibrateGently(doublePulse: Boolean) {
        runCatching {
            val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager
                vm.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
            }
            if (!vibrator.hasVibrator()) return
            val effect = if (doublePulse) {
                VibrationEffect.createWaveform(longArrayOf(0L, 45L, 90L, 65L), -1)
            } else {
                VibrationEffect.createOneShot(45L, VibrationEffect.DEFAULT_AMPLITUDE)
            }
            vibrator.vibrate(effect)
        }
    }

    private data class PhoneAutomationJobPayload(
        val id: String,
        val app: String,
        val targetPackage: String,
        val goal: String,
        val maxSteps: Int
    )

    private data class CapturedUiNode(
        val index: Int,
        val node: AccessibilityNodeInfo,
        val bounds: Rect,
        val clickable: Boolean,
        val editable: Boolean
    )

    private data class UiTreeSnapshot(
        val packageName: String,
        val nodes: List<CapturedUiNode>,
        val allTouchedNodes: List<AccessibilityNodeInfo>,
        val uiTreeJson: JSONArray
    ) {
        fun releaseLegacyNodes() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) return
            val unique = Collections.newSetFromMap(IdentityHashMap<AccessibilityNodeInfo, Boolean>())
            unique.addAll(allTouchedNodes)
            for (node in unique) {
                @Suppress("DEPRECATION")
                runCatching { node.recycle() }
            }
        }
    }

    private data class StepDecision(
        val action: String,
        val nodeIndex: Int? = null,
        val x: Float? = null,
        val y: Float? = null,
        val text: String = "",
        val direction: String = "down",
        val reason: String = "",
        val summary: String = "",
        val submit: Boolean = false,
        val waitMs: Long = WAIT_ACTION_DELAY_MS
    )

    private data class Quad(val x1: Float, val y1: Float, val x2: Float, val y2: Float)

    companion object {
        private const val POLL_API_URL = "${QoneConfig.BASE_URL}/api/mobile/phone-agent/poll"
        private const val STEP_API_URL = "${QoneConfig.BASE_URL}/api/mobile/phone-agent/step"
        private const val CANCEL_API_URL = "${QoneConfig.BASE_URL}/api/mobile/phone-agent/cancel"

        const val ACTION_STOP_AUTOPILOT = "ai.quantumweave.qone.autopilot.ACTION_STOP"
        const val EXTRA_JOB_ID = "ai.quantumweave.qone.autopilot.EXTRA_JOB_ID"

        private const val CHANNEL_AUTOPILOT_LIVE = "qone_autopilot_live"
        private const val ONGOING_NOTIFICATION_ID = 94001
        private const val STATUS_NOTIFICATION_ID = 94002

        private const val POLL_INTERVAL_ACTIVE_MS = 4_000L
        private const val POLL_INTERVAL_IDLE_MS = 20_000L
        private const val APP_LAUNCH_SETTLE_MS = 2_500L
        private const val POST_ACTION_DELAY_MS = 1_200L
        private const val POST_TYPE_DELAY_MS = 1_000L
        private const val POST_SCROLL_DELAY_MS = 1_100L
        private const val WAIT_ACTION_DELAY_MS = 1_800L
        private const val STEP_ERROR_RETRY_DELAY_MS = 1_500L
        private const val TAP_DURATION_MS = 80L
        private const val SWIPE_DURATION_MS = 420L

        private const val MAX_UI_NODES = 70
        private const val MAX_TREE_DEPTH = 28
        private const val DEFAULT_MAX_STEPS = 14
        private const val MAX_ALLOWED_STEPS = 30

        private val serviceRunning = AtomicBoolean(false)

        @Volatile
        private var instanceRef: WeakReference<QoneAccessibilityAgentService>? = null

        fun isServiceRunning(): Boolean = serviceRunning.get() && instanceRef?.get() != null

        fun triggerPollNow(@Suppress("UNUSED_PARAMETER") context: Context) {
            instanceRef?.get()?.wakePoller()
        }

        fun requestStopFromNotification(context: Context, jobId: String?) {
            val service = instanceRef?.get()
            val resolvedJobId = jobId?.takeIf { it.isNotBlank() } ?: service?.activeJobId
            service?.handleStopSignal(resolvedJobId)
            cancelOngoingNotification(context)

            if (!resolvedJobId.isNullOrBlank()) {
                val cookieHeader = readSessionCookies()
                if (!cookieHeader.isNullOrBlank()) {
                    Thread {
                        postCancelToServer(
                            jobId = resolvedJobId,
                            reason = "Stopped by user from notification",
                            cookieHeader = cookieHeader
                        )
                    }.apply {
                        isDaemon = true
                        name = "qone-autopilot-cancel"
                        start()
                    }
                }
            }
        }

        private fun cancelOngoingNotification(context: Context) {
            runCatching {
                NotificationManagerCompat.from(context).cancel(ONGOING_NOTIFICATION_ID)
            }
        }

        private fun ensureAutopilotNotificationChannel(context: Context) {
            val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                ?: return
            val channel = NotificationChannel(
                CHANNEL_AUTOPILOT_LIVE,
                "Qone Phone Autopilot Live",
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = "Shows active on-device Phone Autopilot status with a 1-tap STOP button."
                setShowBadge(false)
                enableVibration(false)
            }
            manager.createNotificationChannel(channel)
        }

        internal fun readSessionCookies(): String? {
            val raw = runCatching {
                val cm = CookieManager.getInstance()
                cm.getCookie(QoneConfig.BASE_URL) ?: cm.getCookie(QoneConfig.TODAY_URL)
            }.getOrNull().orEmpty()

            val hasSession = raw.split(";")
                .map { it.trim() }
                .any { pair ->
                    pair.startsWith("${QoneConfig.SESSION_COOKIE_NAME}=") &&
                        pair.substringAfter("=").isNotBlank()
                }
            return if (hasSession) raw else null
        }

        internal fun postCancelToServer(jobId: String, reason: String, cookieHeader: String) {
            var connection: HttpURLConnection? = null
            try {
                val payload = JSONObject()
                    .put("jobId", jobId)
                    .put("reason", reason)
                    .toString()
                    .toByteArray(Charsets.UTF_8)

                val endpoint = URL(CANCEL_API_URL)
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
                    setRequestProperty("X-Qone-Client", "android-autopilot")
                    setRequestProperty("X-Qone-App-Version", BuildConfig.VERSION_NAME)
                }
                connection.outputStream.use { it.write(payload) }
                connection.responseCode
            } catch (_: Exception) {
                // Best-effort cancellation sync
            } finally {
                connection?.disconnect()
            }
        }
    }
}

/**
 * Handles 1-tap STOP from the ongoing Autopilot notification, immediately halting
 * the on-device step loop and reporting cancellation to Qone's backend.
 */
class QoneAutopilotStopReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val jobId = intent?.getStringExtra(QoneAccessibilityAgentService.EXTRA_JOB_ID)
        QoneAccessibilityAgentService.requestStopFromNotification(context.applicationContext, jobId)
    }
}
