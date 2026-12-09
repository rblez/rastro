import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:http/http.dart' as http;

const rastroVersion = '0.1.0';

final _sensitive = RegExp(
    r'pass|contrase|card|tarjeta|cvv|cvc|ssn|secret|token|apikey|api_key|iban|clave|otp|\bpin\b|cedula|dni|passport|pasaporte|authorization|cookie',
    caseSensitive: false);

bool rastroIsSensitive(String key) => _sensitive.hasMatch(key);

Map<String, Object?> rastroScrub(Map<String, Object?> props) => props.map((k, v) {
      if (rastroIsSensitive(k)) return MapEntry(k, '[masked]');
      if (v is Map<String, Object?>) return MapEntry(k, rastroScrub(v));
      return MapEntry(k, v);
    });

String _uid() {
  final r = Random.secure();
  return List.generate(16, (_) => r.nextInt(256).toRadixString(16).padLeft(2, '0')).join();
}

/// Sends a JSON body and returns the HTTP status, or null on network error.
typedef RastroSender = Future<int?> Function(String body);

class RastroConfig {
  final String? endpoint;
  final String? appId;
  final Map<String, String> headers;
  final int batchSize;
  final Duration flushInterval;
  final int maxQueue;
  final int maxRetries;
  final String? anonymousId;
  final Map<String, Object?> context;
  final Map<String, Object?>? Function(Map<String, Object?> event)? beforeSend;
  final void Function(Map<String, Object?> event)? onEvent;
  final bool debug;

  const RastroConfig({
    this.endpoint,
    this.appId,
    this.headers = const {},
    this.batchSize = 30,
    this.flushInterval = const Duration(seconds: 10),
    this.maxQueue = 5000,
    this.maxRetries = 3,
    this.anonymousId,
    this.context = const {},
    this.beforeSend,
    this.onEvent,
    this.debug = false,
  });
}

/// Rastro client. Events are maps in the Rastro v1 wire protocol.
class Rastro {
  static Rastro? _shared;
  static Rastro? get shared => _shared;

  /// Creates the shared instance once; later calls return it.
  static Rastro start(RastroConfig config, {RastroSender? sender}) => _shared ??= Rastro(config, sender: sender);

  /// Tests only.
  static void resetShared() {
    _shared?.dispose();
    _shared = null;
  }

  final RastroConfig config;
  late final RastroSender _sender;
  final String anonymousId;
  String _sessionId = _uid();
  DateTime _lastActivity = DateTime.now();
  String? _userId;
  bool optedOut = false;
  final Map<String, Object?> _super = {};
  final List<Map<String, Object?>> _queue = [];
  Timer? _timer;
  bool _sending = false;

  Rastro(this.config, {RastroSender? sender}) : anonymousId = config.anonymousId ?? _uid() {
    _sender = sender ?? _post;
    if (config.endpoint != null) {
      _timer = Timer.periodic(config.flushInterval, (_) => flush());
    }
  }

  String get sessionId => _sessionId;

  void track(String name, [Map<String, Object?> props = const {}]) => emit('custom', name: name, props: props);

  void screen(String name, [Map<String, Object?> props = const {}]) =>
      emit('screen_view', name: name, props: props, path: name);

  void identify(String userId, [Map<String, Object?> traits = const {}]) {
    _userId = userId;
    emit('identify', name: userId, props: traits);
  }

  /// Properties merged into every event.
  void register(Map<String, Object?> props) => _super.addAll(props);

  void captureError(Object error, [StackTrace? stack, Map<String, Object?> props = const {}]) {
    final s = (stack ?? StackTrace.current).toString();
    emit('error', name: '${error.runtimeType}: $error'.substring(0, min(200, '${error.runtimeType}: $error'.length)), props: {
      ...props,
      'stack': s.substring(0, min(1500, s.length)),
    });
  }

  void optOut([bool value = true]) {
    optedOut = value;
    if (value) _queue.clear();
  }

  void emit(String type,
      {String? name, Map<String, Object?> props = const {}, String? path, Map<String, Object?>? element}) {
    if (optedOut) return;
    final now = DateTime.now();
    if (now.difference(_lastActivity) > const Duration(minutes: 30)) _sessionId = _uid();
    _lastActivity = now;
    final merged = {..._super, ...props};
    Map<String, Object?>? ev = {
      'type': type,
      if (name != null) 'name': name,
      'ts': now.millisecondsSinceEpoch,
      'sessionId': _sessionId,
      'anonymousId': anonymousId,
      if (_userId != null) 'userId': _userId,
      if (path != null) 'url': path,
      if (path != null) 'path': path,
      if (element != null) 'element': element,
      if (merged.isNotEmpty) 'props': rastroScrub(merged),
      if (config.context.isNotEmpty) 'context': config.context,
    };
    if (config.beforeSend != null) ev = config.beforeSend!(ev);
    if (ev == null) return;
    try {
      config.onEvent?.call(ev);
    } catch (_) {}
    if (config.debug) {
      // ignore: avoid_print
      print('[rastro] ${ev['type']} ${ev['name'] ?? ''}');
    }
    if (config.endpoint == null) return;
    if (_queue.length < config.maxQueue) _queue.add(ev);
    if (_queue.length >= config.batchSize) unawaited(flush());
  }

  /// Sends everything queued.
  Future<void> flush() async {
    if (_sending || config.endpoint == null) return;
    _sending = true;
    try {
      while (_queue.isNotEmpty) {
        final n = min(_queue.length, config.batchSize);
        final batch = _queue.sublist(0, n);
        _queue.removeRange(0, n);
        await _send(batch);
      }
    } finally {
      _sending = false;
    }
  }

  Future<void> _send(List<Map<String, Object?>> batch) async {
    final body = jsonEncode({
      'appId': config.appId,
      'sentAt': DateTime.now().millisecondsSinceEpoch,
      'sdk': {'name': 'rastro-flutter', 'version': rastroVersion},
      'events': batch,
    }, toEncodable: (o) => o.toString());
    for (var attempt = 0; attempt <= config.maxRetries; attempt++) {
      final status = await _sender(body);
      if (status != null && status < 500) return; // sent, or rejected (4xx): done
      await Future<void>.delayed(Duration(milliseconds: min(250 << attempt, 4000)));
    }
  }

  Future<int?> _post(String body) async {
    try {
      final res = await http.post(Uri.parse(config.endpoint!),
          headers: {'content-type': 'application/json', ...config.headers}, body: body);
      return res.statusCode;
    } catch (_) {
      return null;
    }
  }

  void dispose() {
    _timer?.cancel();
    _timer = null;
  }
}
