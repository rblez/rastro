# Rastro (Swift)

Rastro telemetry for iOS, iPadOS, tvOS and macOS. Same wire protocol as the web SDK ([PROTOCOL.md](../../PROTOCOL.md)). No dependencies.

## Install (Swift Package Manager)

Xcode → File → Add Package Dependencies → `https://github.com/rblez/rastro`, product **Rastro**. Or in `Package.swift`: `.package(url: "https://github.com/rblez/rastro", from: "0.1.0")`.

## Use

```swift
import Rastro

// AppDelegate / App init
Rastro.start(Rastro.Config(endpoint: URL(string: "https://api.example.com/events")!, appId: "my-ios"))

Rastro.shared?.identify("user_42", ["plan": "pro"])
Rastro.shared?.track("checkout_started", ["total": 4.99])
```

## Captured automatically (iOS)

| Event | What |
|---|---|
| `screen_view` | Every UIViewController that appears (SwiftUI hosting controllers use their title) |
| `click` | Taps on UIButton, UISwitch, UISegmentedControl, UISlider, UIStepper and any view with button/link traits (SwiftUI `Button`, `Toggle`, `Link`) |
| `focus` / `blur` | UITextField / UITextView, with text length only; secure fields never read |

Give elements stable names with `accessibilityIdentifier` (UIKit) or `.accessibilityIdentifier("cta_buy")` (SwiftUI). Pending events flush when the app goes to background. Turn autocapture off with `config.autocapture = false`.

**Español:** SDK de telemetría para iOS/macOS con el mismo protocolo que el web. Captura solo pantallas, toques en botones e interruptores y campos de texto (solo longitud). Nombra elementos con `accessibilityIdentifier`.
