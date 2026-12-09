package dev.rastro

import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit

/** One telemetry event in the Rastro v1 wire protocol. */
data class RastroEvent(
    val type: String,
    val name: String? = null,
    val ts: Long,
    val sessionId: String,
    val anonymousId: String,
    val userId: String? = null,
    val url: String? = null,
    val path: String? = null,
    val element: RastroElement? = null,
    val props: Map<String, Any?>? = null,
    val context: Map<String, Any?>? = null,
)

data class RastroElement(
    val kind: String,
    val name: String,
    val tag: String? = null,
    val text: String? = null,
    val id: String? = null,
    val role: String? = null,
    val component: String? = null,
    val disabled: Boolean? = null,
)

/** Configuration. Only [endpoint] is required to send. */
data class RastroConfig(
    val endpoint: String? = null,
    val appId: String? = null,
    val headers: Map<String, String> = emptyMap(),
    val batchSize: Int = 30,
    val flushIntervalMs: Long = 10_000,
    val maxQueue: Int = 5_000,
    val maxRetries: Int = 3,
    val anonymousId: String? = null,
    val context: Map<String, Any?> = emptyMap(),
    val beforeSend: ((RastroEvent) -> RastroEvent?)? = null,
    val onEvent: ((RastroEvent) -> Unit)? = null,
    val debug: Boolean = false,
)

/**
 * Rastro telemetry client for the JVM and Android. Thread-safe, batched, no dependencies.
 *
 *     val r = Rastro(RastroConfig(endpoint = "https://api.example.com/events", appId = "my-app"))
 *     r.track("checkout_started", mapOf("total" to 4.99))
 */
class Rastro(
    val config: RastroConfig,
    private val sender: (ByteArray) -> Int? = { body -> post(config, body) },
) {
    companion object {
        const val VERSION = "0.1.0"
        private val SENSITIVE = Regex(
            "pass|contrase|card|tarjeta|cvv|cvc|ssn|secret|token|apikey|api_key|iban|clave|otp|\\bpin\\b|cedula|dni|passport|pasaporte|authorization|cookie",
            RegexOption.IGNORE_CASE,
        )
        private const val SESSION_IDLE_MS = 30 * 60 * 1000L

        @Volatile
        var shared: Rastro? = null
            private set

        /** Creates the shared instance once; later calls return it. */
        @JvmStatic
        @Synchronized
        fun start(config: RastroConfig): Rastro = shared ?: Rastro(config).also { shared = it }

        fun isSensitive(key: String) = SENSITIVE.containsMatchIn(key)

        @Suppress("UNCHECKED_CAST")
        fun scrub(props: Map<String, Any?>): Map<String, Any?> = props.mapValues { (k, v) ->
            when {
                isSensitive(k) -> "[masked]"
                v is Map<*, *> -> scrub(v as Map<String, Any?>)
                else -> v
            }
        }

        internal fun post(config: RastroConfig, body: ByteArray): Int? = try {
            val c = URL(config.endpoint).openConnection() as HttpURLConnection
            c.requestMethod = "POST"
            c.doOutput = true
            c.connectTimeout = 10_000
            c.readTimeout = 10_000
            c.setRequestProperty("content-type", "application/json")
            c.setRequestProperty("user-agent", "rastro-kotlin/$VERSION")
            config.headers.forEach { (k, v) -> c.setRequestProperty(k, v) }
            c.outputStream.use { it.write(body) }
            val code = c.responseCode
            c.disconnect()
            code
        } catch (e: Exception) {
            null
        }
    }

    val anonymousId: String = config.anonymousId ?: UUID.randomUUID().toString()
    @Volatile var sessionId: String = UUID.randomUUID().toString()
        private set
    @Volatile var optedOut = false
    private val lock = Any()
    private val queue = ArrayDeque<RastroEvent>()
    private val superProps = LinkedHashMap<String, Any?>()
    private var userId: String? = null
    private var lastActivity = System.currentTimeMillis()
    private val executor: ScheduledExecutorService? = config.endpoint?.let {
        Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "rastro").apply { isDaemon = true } }.also { ex ->
            ex.scheduleWithFixedDelay({ runCatching { flush() } }, config.flushIntervalMs, config.flushIntervalMs, TimeUnit.MILLISECONDS)
        }
    }

    // ---------- public API ----------

    fun track(name: String, props: Map<String, Any?> = emptyMap()) = emit("custom", name, props)

    fun screen(name: String, props: Map<String, Any?> = emptyMap()) = emit("screen_view", name, props, path = name)

    fun identify(userId: String, traits: Map<String, Any?> = emptyMap()) {
        synchronized(lock) { this.userId = userId }
        emit("identify", userId, traits)
    }

    /** Properties merged into every event (plan, flavour, build…). */
    fun register(props: Map<String, Any?>) = synchronized(lock) { superProps.putAll(props) }

    fun captureError(error: Throwable, props: Map<String, Any?> = emptyMap()) {
        val stack = error.stackTraceToString().take(1500)
        emit("error", "${error.javaClass.simpleName}: ${error.message}".take(200), props + ("stack" to stack))
    }

    fun optOut(value: Boolean = true) {
        optedOut = value
        if (value) synchronized(lock) { queue.clear() }
    }

    /** Sends everything queued, on the calling thread. */
    fun flush() {
        while (true) {
            val batch = drain()
            if (batch.isEmpty()) return
            send(batch)
        }
    }

    /** Flushes on the SDK's background thread. */
    fun flushAsync() {
        executor?.execute { runCatching { flush() } }
    }

    fun shutdown() {
        executor?.shutdown()
        flush()
    }

    // ---------- internals ----------

    fun emit(type: String, name: String? = null, props: Map<String, Any?> = emptyMap(), path: String? = null, element: RastroElement? = null) {
        if (optedOut) return
        val now = System.currentTimeMillis()
        val merged: Map<String, Any?>
        val uid: String?
        val sid: String
        synchronized(lock) {
            if (now - lastActivity > SESSION_IDLE_MS) sessionId = UUID.randomUUID().toString()
            lastActivity = now
            merged = superProps + props
            uid = userId
            sid = sessionId
        }
        var ev: RastroEvent? = RastroEvent(
            type = type, name = name, ts = now, sessionId = sid, anonymousId = anonymousId, userId = uid,
            url = path, path = path, element = element,
            props = if (merged.isEmpty()) null else scrub(merged),
            context = config.context.ifEmpty { null },
        )
        config.beforeSend?.let { ev = it(ev!!) }
        val e = ev ?: return
        runCatching { config.onEvent?.invoke(e) }
        if (config.debug) println("[rastro] ${e.type} ${e.name ?: ""}")
        if (config.endpoint == null) return
        val full = synchronized(lock) {
            if (queue.size < config.maxQueue) queue.addLast(e)
            queue.size >= config.batchSize
        }
        if (full) flushAsync()
    }

    private fun drain(): List<RastroEvent> = synchronized(lock) {
        val out = ArrayList<RastroEvent>(minOf(queue.size, config.batchSize))
        while (out.size < config.batchSize && queue.isNotEmpty()) out.add(queue.removeFirst())
        out
    }

    private fun send(batch: List<RastroEvent>) {
        val body = Json.batch(config.appId, System.currentTimeMillis(), batch).toByteArray(Charsets.UTF_8)
        for (attempt in 0..config.maxRetries) {
            val status = sender(body)
            if (status != null && status < 500) return // 2xx sent, 4xx rejected: done either way
            Thread.sleep(minOf(250L shl attempt, 4_000L))
        }
    }
}
