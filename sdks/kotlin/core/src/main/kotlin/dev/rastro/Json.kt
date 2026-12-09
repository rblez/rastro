package dev.rastro

/** Minimal JSON encoder so the core needs no dependencies. */
internal object Json {
    fun batch(appId: String?, sentAt: Long, events: List<RastroEvent>): String = encode(
        mapOf(
            "appId" to appId,
            "sentAt" to sentAt,
            "sdk" to mapOf("name" to "rastro-kotlin", "version" to Rastro.VERSION),
            "events" to events.map { event(it) },
        ),
    )

    private fun event(e: RastroEvent): Map<String, Any?> = linkedMapOf(
        "type" to e.type, "name" to e.name, "ts" to e.ts, "sessionId" to e.sessionId, "anonymousId" to e.anonymousId,
        "userId" to e.userId, "url" to e.url, "path" to e.path,
        "element" to e.element?.let {
            linkedMapOf(
                "kind" to it.kind, "name" to it.name, "tag" to it.tag, "text" to it.text, "id" to it.id,
                "role" to it.role, "component" to it.component, "disabled" to it.disabled,
            )
        },
        "props" to e.props, "context" to e.context,
    )

    fun encode(v: Any?): String = StringBuilder().also { write(it, v) }.toString()

    private fun write(sb: StringBuilder, v: Any?) {
        when (v) {
            null -> sb.append("null")
            is String -> string(sb, v)
            is Boolean -> sb.append(v)
            is Int, is Long, is Short, is Byte -> sb.append(v.toString())
            is Double -> if (v.isFinite()) sb.append(v.toString()) else sb.append("null")
            is Float -> if (v.isFinite()) sb.append(v.toString()) else sb.append("null")
            is Number -> sb.append(v.toString())
            is Map<*, *> -> {
                sb.append('{')
                var first = true
                for ((k, value) in v) {
                    if (value == null) continue // omit nulls
                    if (!first) sb.append(',')
                    first = false
                    string(sb, k.toString())
                    sb.append(':')
                    write(sb, value)
                }
                sb.append('}')
            }
            is Iterable<*> -> {
                sb.append('[')
                v.forEachIndexed { i, x -> if (i > 0) sb.append(','); write(sb, x) }
                sb.append(']')
            }
            is Array<*> -> write(sb, v.asList())
            else -> string(sb, v.toString())
        }
    }

    private fun string(sb: StringBuilder, s: String) {
        sb.append('"')
        for (c in s) {
            when (c) {
                '"' -> sb.append("\\\"")
                '\\' -> sb.append("\\\\")
                '\n' -> sb.append("\\n")
                '\r' -> sb.append("\\r")
                '\t' -> sb.append("\\t")
                else -> if (c < ' ') sb.append(String.format("\\u%04x", c.code)) else sb.append(c)
            }
        }
        sb.append('"')
    }
}
