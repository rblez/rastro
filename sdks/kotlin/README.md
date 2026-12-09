# Rastro (Kotlin / Android / JVM)

Rastro telemetry for Android apps and any JVM service (Kotlin, Java, Spring, Ktor). Same wire protocol as the web SDK ([PROTOCOL.md](../../PROTOCOL.md)). The core has no dependencies.

| Module | For |
|---|---|
| `core` | JVM: servers, workers, desktop. `Rastro(RastroConfig(...))` |
| `android` | Android apps, with automatic capture |

## Android

```kotlin
class App : Application() {
    override fun onCreate() {
        super.onCreate()
        RastroAndroid.start(this, RastroConfig(endpoint = "https://api.example.com/events", appId = "my-android"))
    }
}

Rastro.shared?.track("checkout_started", mapOf("total" to 4.99))
Rastro.shared?.identify("user_42")
```

Captured automatically: `screen_view` per Activity, `click` on any clickable view (Button, CheckBox, Switch, RadioButton, list items, views with click listeners), `focus`/`blur` on EditText with length only (password fields never read). Name views with a resource id, `contentDescription`, or `view.setTag(R.id.rastro_name, "cta_buy")`.

Jetpack Compose: taps are reported on the hosting view; use `track()` for named Compose actions.

## JVM / Java


```kotlin
val r = Rastro(RastroConfig(endpoint = "https://api.example.com/events", appId = "my-service"))
r.track("order_paid", mapOf("total" to 4.99))
r.captureError(e)
r.shutdown() // flush on exit
```

**Español:** SDK para Android y JVM con el mismo protocolo que el web. En Android captura solo pantallas, toques en vistas clicables y campos de texto (solo longitud). Nombra vistas con su id, `contentDescription` o `setTag(R.id.rastro_name, ...)`.
