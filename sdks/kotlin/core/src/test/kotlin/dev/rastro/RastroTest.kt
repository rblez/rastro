package dev.rastro

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class RastroTest {
    @Test
    fun sendsProtocolBatchAndMasks() {
        val bodies = mutableListOf<String>()
        val r = Rastro(RastroConfig(endpoint = "https://x.test/e", appId = "android", flushIntervalMs = 3_600_000)) {
            bodies.add(String(it)); 204
        }
        r.register(mapOf("plan" to "pro"))
        r.identify("u1")
        r.track("checkout_started", mapOf("total" to 4.99, "card_number" to "4111", "note" to "a\"b"))
        r.screen("Home")
        r.flush()
        assertEquals(1, bodies.size)
        val b = bodies[0]
        assertTrue(b.contains("\"appId\":\"android\""), b)
        assertTrue(b.contains("\"name\":\"rastro-kotlin\""), b)
        assertTrue(b.contains("\"type\":\"identify\""), b)
        assertTrue(b.contains("\"card_number\":\"[masked]\""), b)
        assertTrue(b.contains("\"plan\":\"pro\""), b)
        assertTrue(b.contains("\"note\":\"a\\\"b\""), b)
        assertTrue(b.contains("\"type\":\"screen_view\",\"name\":\"Home\""), b)
        assertTrue(b.contains("\"userId\":\"u1\""), b)
        r.shutdown()
    }

    @Test
    fun retries5xxDrops4xx() {
        val codes = ArrayDeque(listOf(503, 204, 400, 204))
        var calls = 0
        val r = Rastro(RastroConfig(endpoint = "https://x.test/e", flushIntervalMs = 3_600_000)) { calls++; codes.removeFirst() }
        r.track("x"); r.flush()
        assertEquals(2, calls)
        r.track("y"); r.flush()
        assertEquals(3, calls)
        r.shutdown()
    }

    @Test
    fun beforeSendOnEventOptOutAndErrors() {
        val seen = mutableListOf<RastroEvent>()
        val r = Rastro(RastroConfig(beforeSend = { if (it.name == "drop") null else it }, onEvent = { seen.add(it) }))
        r.track("keep")
        r.track("drop")
        r.captureError(IllegalStateException("boom"))
        r.optOut()
        r.track("after")
        assertEquals(listOf("keep", "IllegalStateException: boom"), seen.map { it.name })
        assertTrue((seen[1].props!!["stack"] as String).contains("IllegalStateException"))
    }

    @Test
    fun sensitiveNames() {
        assertTrue(Rastro.isSensitive("contraseña"))
        assertTrue(Rastro.isSensitive("api_key"))
        assertTrue(!Rastro.isSensitive("shipping_city"))
    }
}
