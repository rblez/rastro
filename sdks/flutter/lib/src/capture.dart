import 'package:flutter/cupertino.dart' show CupertinoButton, CupertinoSwitch;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';

import 'client.dart';

/// Sends `screen_view` for every named route that is pushed or revealed.
class RastroNavigatorObserver extends NavigatorObserver {
  void _screen(Route<dynamic>? route) {
    final name = route?.settings.name;
    if (route is PageRoute && name != null) Rastro.shared?.screen(name);
  }

  @override
  void didPush(Route<dynamic> route, Route<dynamic>? previousRoute) => _screen(route);

  @override
  void didReplace({Route<dynamic>? newRoute, Route<dynamic>? oldRoute}) => _screen(newRoute);

  @override
  void didPop(Route<dynamic> route, Route<dynamic>? previousRoute) => _screen(previousRoute);
}

/// Wrap your app once. Captures `click` on interactive widgets (buttons, InkWell, GestureDetector with onTap,
/// ListTile, Checkbox, Switch, Radio, Chip, menu and dropdown buttons) and `focus` / `blur` on text fields
/// (length only; obscured fields never read). Name widgets with `Key('cta_buy')` / `ValueKey('cta_buy')`.
class RastroCapture extends StatefulWidget {
  final Widget child;
  const RastroCapture({super.key, required this.child});

  @override
  State<RastroCapture> createState() => _RastroCaptureState();
}

class _RastroCaptureState extends State<RastroCapture> {
  FocusNode? _lastFocus;
  Map<String, Object?>? _lastField;
  EditableText? _lastEditable;

  @override
  void initState() {
    super.initState();
    FocusManager.instance.addListener(_onFocus);
  }

  @override
  void dispose() {
    FocusManager.instance.removeListener(_onFocus);
    super.dispose();
  }

  void _onFocus() {
    final node = FocusManager.instance.primaryFocus;
    if (identical(node, _lastFocus)) return;
    final r = Rastro.shared;
    if (_lastField != null && _lastEditable != null && r != null) {
      final len = _lastEditable!.controller.text.length;
      r.emit('blur', name: _lastField!['name'] as String?, props: {'length': len, 'empty': len == 0}, element: _lastField);
    }
    _lastFocus = node;
    _lastField = null;
    _lastEditable = null;
    final ctx = node?.context;
    if (ctx == null || r == null) return;
    EditableText? editable;
    if (ctx.widget is EditableText) {
      editable = ctx.widget as EditableText;
    } else {
      ctx.visitAncestorElements((e) {
        if (e.widget is EditableText) {
          editable = e.widget as EditableText;
          return false;
        }
        return true;
      });
      editable ??= _findDescendant<EditableText>(ctx);
    }
    if (editable == null) return;
    final field = RastroWidgets.describeField(ctx, editable!);
    _lastField = field;
    _lastEditable = editable;
    r.emit('focus', name: field['name'] as String?, element: field);
  }

  T? _findDescendant<T extends Widget>(BuildContext ctx) {
    T? found;
    void visit(Element e) {
      if (found != null) return;
      if (e.widget is T) {
        found = e.widget as T;
        return;
      }
      e.visitChildren(visit);
    }

    (ctx as Element).visitChildren(visit);
    return found;
  }

  void _onPointerUp(PointerUpEvent event) {
    final r = Rastro.shared;
    if (r == null) return;
    final hit = RastroWidgets.findInteractive(context as Element, event.position);
    if (hit == null) return;
    final el = RastroWidgets.describe(hit);
    if (el['kind'] == 'input' || el['kind'] == 'password') return; // focus covers fields
    r.emit('click',
        name: el['name'] as String?,
        props: {'x': event.position.dx.round(), 'y': event.position.dy.round()},
        element: el);
  }

  @override
  Widget build(BuildContext context) =>
      Listener(behavior: HitTestBehavior.translucent, onPointerUp: _onPointerUp, child: widget.child);
}

/// Widget-tree helpers used by [RastroCapture].
class RastroWidgets {
  /// The kind for an interactive widget, or null.
  static String? kindOf(Widget w) {
    if (w is ButtonStyleButton || w is IconButton || w is FloatingActionButton || w is BackButton || w is CloseButton) {
      return 'button';
    }
    if (w is Checkbox || w is CheckboxListTile) return 'checkbox';
    if (w is Switch || w is SwitchListTile || w is CupertinoSwitch) return 'switch';
    if (w is CupertinoButton && w.onPressed != null) return 'button';
    if (w is Radio || w is RadioListTile) return 'radio';
    if (w is Slider) return 'range';
    if (w is PopupMenuButton || w is DropdownButton) return 'combobox';
    if (w is Tab) return 'tab';
    if (w is ListTile && (w.onTap != null || w.onLongPress != null)) return 'option';
    if (w is Chip || w is ActionChip || w is FilterChip || w is ChoiceChip || w is InputChip) return 'button';
    if (w is TextField || w is TextFormField) return 'input';
    if (w is InkWell && (w.onTap != null || w.onLongPress != null)) return 'clickable';
    if (w is GestureDetector && (w.onTap != null || w.onLongPress != null || w.onDoubleTap != null)) return 'clickable';
    return null;
  }

  /// Deepest interactive element whose box contains [position] (global coordinates).
  static Element? findInteractive(Element root, Offset position) {
    Element? best;
    // insideControl: an ancestor already matched as a real control (button, checkbox…), so the
    // InkWell / GestureDetector it builds internally must not replace it.
    void visit(Element e, bool insideControl) {
      var inside = insideControl;
      final ro = e.renderObject;
      if (ro is RenderBox && ro.hasSize && ro.attached) {
        final local = ro.globalToLocal(position);
        if (!ro.size.contains(local)) {
          if (e is RenderObjectElement) return;
        } else {
          final kind = kindOf(e.widget);
          if (kind != null && !(kind == 'clickable' && insideControl)) {
            best = e;
            if (kind != 'clickable') inside = true;
          }
        }
      }
      e.visitChildren((c) => visit(c, inside));
    }

    root.visitChildren((c) => visit(c, false));
    return best;
  }

  static String? _keyName(Widget w) {
    final k = w.key;
    if (k is ValueKey) return '${k.value}';
    return null;
  }

  static String? _text(Element e) {
    String? found;
    void visit(Element c) {
      if (found != null) return;
      final w = c.widget;
      if (w is Text) {
        found = w.data ?? w.textSpan?.toPlainText();
      } else if (w is Icon && w.semanticLabel != null) {
        found = w.semanticLabel;
      } else if (w is Tooltip && w.message != null) {
        found = w.message;
      }
      if (found == null) c.visitChildren(visit);
    }

    final w = e.widget;
    if (w is IconButton && w.tooltip != null) return w.tooltip;
    if (w is FloatingActionButton && w.tooltip != null) return w.tooltip;
    if (w is Tab && w.text != null) return w.text;
    visit(e);
    return found;
  }

  static String? _component(Element e) {
    String? name;
    e.visitAncestorElements((a) {
      if (a is StatefulElement || a is StatelessElement) {
        final t = a.widget.runtimeType.toString();
        if (!t.startsWith('_') && !_framework.contains(t)) {
          name = t;
          return false;
        }
      }
      return true;
    });
    return name;
  }

  static const _framework = {
    'Material', 'InkWell', 'InkResponse', 'Builder', 'GestureDetector', 'Semantics', 'Padding', 'Center',
    'Container', 'Row', 'Column', 'Expanded', 'Scaffold', 'MaterialApp', 'Listener', 'RastroCapture',
  };

  static Map<String, Object?> describe(Element e) {
    final w = e.widget;
    final kind = kindOf(w) ?? 'clickable';
    final text = _text(e);
    final key = _keyName(w);
    final name = (key ?? text ?? kind);
    return {
      'kind': kind,
      'tag': w.runtimeType.toString(),
      'name': name.length > 60 ? name.substring(0, 60) : name,
      if (text != null) 'text': text.length > 60 ? text.substring(0, 60) : text,
      if (key != null) 'id': key,
      if (_component(e) != null) 'component': _component(e),
    };
  }

  static Map<String, Object?> describeField(BuildContext ctx, EditableText editable) {
    String? label;
    String? key;
    (ctx as Element).visitAncestorElements((a) {
      final w = a.widget;
      if (w is TextField) {
        label = w.decoration?.labelText ?? w.decoration?.hintText;
        key = _keyName(w);
        return false;
      }
      if (w is TextFormField) {
        key = _keyName(w);
        return true; // keep going to find the inner TextField label
      }
      return true;
    });
    final secure = editable.obscureText;
    final name = key ?? label ?? (secure ? 'password' : 'input');
    return {
      'kind': secure ? 'password' : 'input',
      'tag': 'TextField',
      'name': name.length > 60 ? name.substring(0, 60) : name,
      if (key != null) 'id': key,
      if (_component(ctx) != null) 'component': _component(ctx),
    };
  }
}

