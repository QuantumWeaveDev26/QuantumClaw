package ai.quantumweave.qone

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Address
import android.location.Geocoder
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import android.webkit.CookieManager
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

/**
 * Play-Store-safe GPS & network location synchronizer using standard Android LocationManager
 * and Geocoder (zero Google Play Services dependency).
 */
object LocationSyncHelper {

    private const val AUTO_SYNC_MIN_INTERVAL_MS = 2 * 60 * 1000L
    private const val FRESH_LAST_KNOWN_MAX_AGE_MS = 3 * 60 * 1000L
    private const val FRESH_FIX_TIMEOUT_SEC = 8L
    private const val GEOCODER_TIMEOUT_SEC = 5L

    private val isSyncInFlight = AtomicBoolean(false)

    fun hasLocationPermission(context: Context): Boolean {
        val fine = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        val coarse = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_COARSE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        return fine || coarse
    }

    private fun hasFineLocationPermission(context: Context): Boolean {
        return ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
    }

    fun syncLocation(
        context: Context,
        force: Boolean = false,
        onComplete: ((Boolean, JSONObject?) -> Unit)? = null
    ) {
        val appContext = context.applicationContext
        if (!hasLocationPermission(appContext)) {
            onComplete?.invoke(false, null)
            return
        }

        val cookieHeader = readSessionCookies()
        if (cookieHeader == null) {
            onComplete?.invoke(false, null)
            return
        }

        val prefs = QonePreferences(appContext)
        val nowMs = System.currentTimeMillis()
        if (!force && nowMs - prefs.lastLocationSyncMs < AUTO_SYNC_MIN_INTERVAL_MS) {
            onComplete?.invoke(false, null)
            return
        }

        if (!isSyncInFlight.compareAndSet(false, true)) {
            return
        }

        Thread {
            try {
                val location = resolveBestLocation(appContext, preferFresh = force)
                if (location == null) {
                    onComplete?.invoke(false, null)
                    return@Thread
                }

                val geocoded = reverseGeocode(appContext, location.latitude, location.longitude)
                val payload = buildPayloadJson(location, geocoded)
                val uploaded = postLocationPayload(payload, cookieHeader)
                if (uploaded) {
                    prefs.lastLocationSyncMs = System.currentTimeMillis()
                }
                onComplete?.invoke(uploaded, payload)
            } catch (_: Exception) {
                onComplete?.invoke(false, null)
            } finally {
                isSyncInFlight.set(false)
            }
        }.apply {
            isDaemon = true
            name = "qone-location-sync"
            start()
        }
    }

    private fun readSessionCookies(): String? {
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

    @SuppressLint("MissingPermission")
    private fun resolveBestLocation(context: Context, preferFresh: Boolean): Location? {
        val manager = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
            ?: return null

        val lastKnown = getBestLastKnownLocation(context, manager)
        val nowMs = System.currentTimeMillis()
        val lastKnownIsFresh = lastKnown != null &&
            (nowMs - lastKnown.time) in 0L..FRESH_LAST_KNOWN_MAX_AGE_MS &&
            (!lastKnown.hasAccuracy() || lastKnown.accuracy <= 250f)

        if (lastKnownIsFresh && !preferFresh) {
            return lastKnown
        }

        val fresh = requestFreshLocation(context, manager)
        return pickBetterLocation(fresh, lastKnown)
    }

    @SuppressLint("MissingPermission")
    private fun getBestLastKnownLocation(context: Context, manager: LocationManager): Location? {
        val allowFine = hasFineLocationPermission(context)
        val candidates = buildList {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                add(LocationManager.FUSED_PROVIDER)
            }
            if (allowFine) {
                add(LocationManager.GPS_PROVIDER)
            }
            add(LocationManager.NETWORK_PROVIDER)
            add(LocationManager.PASSIVE_PROVIDER)
        }

        var best: Location? = null
        val availableProviders = runCatching { manager.allProviders }.getOrDefault(emptyList())
        for (provider in candidates) {
            if (provider !in availableProviders) continue
            val loc = runCatching { manager.getLastKnownLocation(provider) }.getOrNull() ?: continue
            best = pickBetterLocation(loc, best)
        }
        return best
    }

    @SuppressLint("MissingPermission")
    private fun requestFreshLocation(context: Context, manager: LocationManager): Location? {
        val allowFine = hasFineLocationPermission(context)
        val enabledProviders = buildList {
            val all = runCatching { manager.allProviders }.getOrDefault(emptyList())
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                LocationManager.FUSED_PROVIDER in all &&
                runCatching { manager.isProviderEnabled(LocationManager.FUSED_PROVIDER) }.getOrDefault(false)
            ) {
                add(LocationManager.FUSED_PROVIDER)
            }
            if (LocationManager.NETWORK_PROVIDER in all &&
                runCatching { manager.isProviderEnabled(LocationManager.NETWORK_PROVIDER) }.getOrDefault(false)
            ) {
                add(LocationManager.NETWORK_PROVIDER)
            }
            if (allowFine &&
                LocationManager.GPS_PROVIDER in all &&
                runCatching { manager.isProviderEnabled(LocationManager.GPS_PROVIDER) }.getOrDefault(false)
            ) {
                add(LocationManager.GPS_PROVIDER)
            }
        }

        val provider = enabledProviders.firstOrNull() ?: return null
        val resultRef = AtomicReference<Location?>(null)
        val latch = CountDownLatch(1)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val cancellationSignal = CancellationSignal()
            val directExecutor = Executor { runnable -> runnable.run() }
            runCatching {
                manager.getCurrentLocation(provider, cancellationSignal, directExecutor) { loc ->
                    if (loc != null) {
                        resultRef.compareAndSet(null, loc)
                    }
                    latch.countDown()
                }
            }.onFailure {
                latch.countDown()
            }

            val completed = runCatching {
                latch.await(FRESH_FIX_TIMEOUT_SEC, TimeUnit.SECONDS)
            }.getOrDefault(false)
            if (!completed) {
                runCatching { cancellationSignal.cancel() }
            }
            return resultRef.get()
        }

        val mainHandler = Handler(Looper.getMainLooper())
        val listener = object : LocationListener {
            override fun onLocationChanged(location: Location) {
                resultRef.compareAndSet(null, location)
                latch.countDown()
            }

            @Deprecated("Deprecated in Android API 29")
            override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
            override fun onProviderEnabled(provider: String) {}
            override fun onProviderDisabled(provider: String) {}
        }

        mainHandler.post {
            runCatching {
                @Suppress("DEPRECATION")
                manager.requestSingleUpdate(provider, listener, Looper.getMainLooper())
            }.onFailure {
                latch.countDown()
            }
        }

        val completed = runCatching {
            latch.await(FRESH_FIX_TIMEOUT_SEC, TimeUnit.SECONDS)
        }.getOrDefault(false)
        if (!completed) {
            mainHandler.post {
                runCatching { manager.removeUpdates(listener) }
            }
        }
        return resultRef.get()
    }

    private fun pickBetterLocation(candidate: Location?, currentBest: Location?): Location? {
        if (candidate == null) return currentBest
        if (currentBest == null) return candidate

        val timeDelta = candidate.time - currentBest.time
        val isSignificantlyNewer = timeDelta > 2 * 60 * 1000L
        val isSignificantlyOlder = timeDelta < -2 * 60 * 1000L
        if (isSignificantlyNewer) return candidate
        if (isSignificantlyOlder) return currentBest

        val accuracyDelta = candidate.accuracy - currentBest.accuracy
        return when {
            accuracyDelta < 0 -> candidate
            timeDelta > 0 && accuracyDelta <= 100f -> candidate
            else -> currentBest
        }
    }

    private fun reverseGeocode(context: Context, lat: Double, lng: Double): GeocodedAddress? {
        if (!Geocoder.isPresent()) return null
        val geocoder = Geocoder(context, Locale.getDefault())

        val address: Address? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val ref = AtomicReference<Address?>(null)
            val latch = CountDownLatch(1)
            runCatching {
                geocoder.getFromLocation(lat, lng, 1, object : Geocoder.GeocodeListener {
                    override fun onGeocode(addresses: MutableList<Address>) {
                        ref.set(addresses.firstOrNull())
                        latch.countDown()
                    }

                    override fun onError(errorMessage: String?) {
                        latch.countDown()
                    }
                })
            }.onFailure {
                latch.countDown()
            }
            runCatching { latch.await(GEOCODER_TIMEOUT_SEC, TimeUnit.SECONDS) }
            ref.get()
        } else {
            runCatching {
                @Suppress("DEPRECATION")
                geocoder.getFromLocation(lat, lng, 1)?.firstOrNull()
            }.getOrNull()
        }

        if (address == null) return null

        val area = address.subLocality?.trim().takeIf { !it.isNullOrEmpty() }
            ?: address.thoroughfare?.trim().takeIf { !it.isNullOrEmpty() }
            ?: address.featureName?.trim().takeIf { !it.isNullOrEmpty() }
        val city = address.locality?.trim().takeIf { !it.isNullOrEmpty() }
            ?: address.subAdminArea?.trim().takeIf { !it.isNullOrEmpty() }
        val state = address.adminArea?.trim().takeIf { !it.isNullOrEmpty() }
        val postalCode = address.postalCode?.trim().takeIf { !it.isNullOrEmpty() }

        val formattedAddress = buildList {
            for (i in 0..address.maxAddressLineIndex) {
                val line = address.getAddressLine(i)?.trim()
                if (!line.isNullOrEmpty()) add(line)
            }
        }.joinToString(", ").ifBlank {
            listOfNotNull(area, city, state, postalCode).joinToString(", ")
        }.takeIf { it.isNotBlank() }

        return GeocodedAddress(
            area = area,
            city = city,
            state = state,
            postalCode = postalCode,
            address = formattedAddress
        )
    }

    private fun buildPayloadJson(location: Location, geocoded: GeocodedAddress?): JSONObject {
        return JSONObject().apply {
            put("lat", location.latitude)
            put("lng", location.longitude)
            if (location.hasAccuracy()) {
                put("accuracyMeters", location.accuracy.toDouble())
            }
            geocoded?.area?.let { put("area", it) }
            geocoded?.city?.let { put("city", it) }
            geocoded?.state?.let { put("state", it) }
            geocoded?.postalCode?.let { put("postalCode", it) }
            geocoded?.address?.let { put("address", it) }
            put("source", "android_gps")
        }
    }

    private fun postLocationPayload(payload: JSONObject, cookieHeader: String): Boolean {
        var connection: HttpURLConnection? = null
        return try {
            val bytes = payload.toString().toByteArray(Charsets.UTF_8)
            val endpoint = URL(QoneConfig.LOCATION_API_URL)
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
                setRequestProperty("X-Qone-App-Version", BuildConfig.VERSION_NAME)
            }
            connection.outputStream.use { it.write(bytes) }
            connection.responseCode in 200..299
        } catch (_: Exception) {
            false
        } finally {
            connection?.disconnect()
        }
    }

    private data class GeocodedAddress(
        val area: String?,
        val city: String?,
        val state: String?,
        val postalCode: String?,
        val address: String?
    )
}
