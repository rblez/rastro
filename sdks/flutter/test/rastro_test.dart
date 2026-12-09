import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rastro/rastro.dart';

void main() {
  tearDown(Rastro.resetShared);

  test('sends protocol batch and masks sensitive keys', () async {
    final bodies = <Map<String, dynamic>>[];
    final r = Rastro(const RastroConfig(endpoint: 'https://x.test/e', appId: 'flutter', flushInterval: Duration(hours: 1)),
        sender: (b) async {
      bodies.add(jsonDecode(b) as Map<String, dynamic>);
      return 204;
    });
    r.register({'plan': 'pro'});
    r.identify('u1');
    r.track('checkout_started', {'total': 4.99, 'card_number': '4111'});
    r.screen('/home');
    await r.flush();
    expect(bodies, hasLength(1));
    final b = bodies.first;
    expect(b['appId'], 'flutter');
    expect(b['sdk']['name'], 'rastro-flutter');
    final events = (b['events'] as List).cast<Map<String, dynamic>>();
    expect(events.map((e) => e['type']), ['identify', 'custom', 'screen_view']);
    expect(events[1]['props'], {'plan': 'pro', 'total': 4.99, 'card_number': '[masked]'});
    expect(events[1]['userId'], 'u1');
    expect(events[2]['path'], '/home');
    r.dispose();
  });

  test('retries 5xx, drops 4xx', () async {
    final codes = [503, 204, 400, 204];
    var calls = 0;
    final r = Rastro(const RastroConfig(endpoint: 'https://x.test/e', flushInterval: Duration(hours: 1)), sender: (_) async {
      calls++;
      return codes.removeAt(0);
    });
    r.track('x');
    await r.flush();
    expect(calls, 2);
    r.track('y');
    await r.flush();
    expect(calls, 3);
    r.dispose();
  });

  testWidgets('autocaptures taps, fields and screens', (tester) async {
    final events = <Map<String, Object?>>[];
    Rastro.start(RastroConfig(onEvent: events.add));
    await tester.pumpWidget(RastroCapture(
      child: MaterialApp(
        navigatorObservers: [RastroNavigatorObserver()],
        initialRoute: '/',
        routes: {
          '/': (_) => Scaffold(
                body: Column(children: [
                  ElevatedButton(key: const ValueKey('cta_buy'), onPressed: () {}, child: const Text('Buy')),
                  TextButton(onPressed: () {}, child: const Text('More')),
                  const TextField(decoration: InputDecoration(labelText: 'Email')),
                  const TextField(key: ValueKey('pwd'), obscureText: true),
                  const Text('not interactive'),
                ]),
              ),
        },
      ),
    ));
    await tester.tap(find.byKey(const ValueKey('cta_buy')));
    await tester.tap(find.text('More'));
    await tester.tap(find.text('not interactive'));
    await tester.tap(find.byType(TextField).first);
    await tester.enterText(find.byType(TextField).first, 'abc');
    await tester.tap(find.byKey(const ValueKey('pwd')));
    await tester.pump();

    expect(events.where((e) => e['type'] == 'screen_view').map((e) => e['name']), contains('/'));
    final clicks = events.where((e) => e['type'] == 'click').toList();
    expect(clicks.map((e) => e['name']), ['cta_buy', 'More']);
    expect((clicks.first['element'] as Map)['kind'], 'button');
    final focus = events.where((e) => e['type'] == 'focus').map((e) => e['name']).toList();
    expect(focus, ['Email', 'pwd']);
    final blur = events.firstWhere((e) => e['type'] == 'blur');
    expect(blur['props'], {'length': 3, 'empty': false});
    expect(jsonEncode(events).contains('abc'), isFalse);
  });
}
