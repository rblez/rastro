/// Rastro telemetry for Flutter.
///
/// ```dart
/// void main() {
///   Rastro.start(const RastroConfig(endpoint: 'https://api.example.com/events', appId: 'my-flutter'));
///   runApp(RastroCapture(child: MaterialApp(navigatorObservers: [RastroNavigatorObserver()], home: Home())));
/// }
/// ```
library rastro;

export 'src/client.dart';
export 'src/capture.dart';
