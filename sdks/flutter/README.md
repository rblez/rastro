# rastro (Flutter)

Rastro telemetry for Flutter (iOS, Android, web, desktop). Same wire protocol as the web SDK ([PROTOCOL.md](../../PROTOCOL.md)).

```yaml
dependencies:
  rastro:
    git:
      url: https://github.com/rblez/rastro
      path: sdks/flutter
```

```dart
void main() {
  Rastro.start(const RastroConfig(endpoint: 'https://api.example.com/events', appId: 'my-flutter'));
  runApp(RastroCapture(
    child: MaterialApp(navigatorObservers: [RastroNavigatorObserver()], home: const Home()),
  ));
}

Rastro.shared?.track('checkout_started', {'total': 4.99});
```

Captured automatically: `screen_view` for named routes, `click` on buttons, InkWell, GestureDetector with onTap, ListTile, Checkbox, Switch, Radio, chips, tabs and menus, and `focus`/`blur` on text fields with length only (obscured fields never read). Name widgets with `ValueKey('cta_buy')`.

**Español:** SDK para Flutter con el mismo protocolo que el web. Envuelve la app en `RastroCapture` y añade `RastroNavigatorObserver`: captura pantallas, toques en widgets interactivos y campos de texto (solo longitud).
