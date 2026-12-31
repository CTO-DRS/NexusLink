import 'dart:async';

import 'package:socket_io_client/socket_io_client.dart' as sio;

import '../core/protocol.dart';

/// NexusLink — عميل القناة الموحدة في وكيل الهاتف (عقد §46).
///
/// قبلها: كل خدمة في الواجهة تفتح اتصال socket.io خاصًا عبر البوابة
/// (?XTransformPort=3003..3009). الآن في وضع gateway: اتصال خارجي واحد
/// مشترك إلى ?XTransformPort=3012 وقنوات منطقية مسماة (chan:join ثم
/// chan:msg {channel,event,args}) — مرآة عميل الواجهة src/lib/unified-socket.ts.
/// وضع direct يبقى على مسار الجسر القديم حرفيًا: 3012 خلف البوابة على
/// loopback ولا يُبلغ مباشرة من الشبكة، فلا هجرة ممكنة هناك.
/// الأمان لا يتغير: رمز الاقتران على البوابة كما هو، وحمولات القنوات
/// تمر مغلفة فقط — لا فك ولا إعادة كتابة لمحتواها هنا.

/// اسم القناة المنطقية لمنفذ جسر — مرآة سجل الخادم (unified-channel-core).
String? channelNameForPort(int bridgePort) => switch (bridgePort) {
      NexusPorts.comms => 'comms',
      NexusPorts.remote => 'remote',
      NexusPorts.media => 'media',
      NexusPorts.guard => 'guard',
      NexusPorts.prod => 'prod',
      NexusPorts.automation => 'automation',
      NexusPorts.sec => 'security',
      _ => null,
    };

/// مغلف chan:msg الصادر. حدث محجوز chan:* لا يعبر أبدًا (يرفضه الخادم).
Map<String, dynamic>? encodeEnvelope(String channel, String event, List<dynamic> args) {
  if (event.isEmpty || event.length > 128 || event.startsWith('chan:')) return null;
  if (args.length > 8) return null;
  return {'channel': channel, 'event': event, 'args': args};
}

/// فك مغلف chan:msg الوارد — null لأي شكل غير صالح.
({String channel, String event, List<dynamic> args})? decodeEnvelope(dynamic raw) {
  if (raw is! Map) return null;
  final channel = raw['channel'];
  final event = raw['event'];
  final args = raw['args'];
  if (channel is! String || channelNameForPort(_portForName(channel) ?? -1) == null) return null;
  if (event is! String || event.isEmpty || event.startsWith('chan:')) return null;
  if (args is! List) return null;
  return (channel: channel, event: event, args: List<dynamic>.from(args));
}

int? _portForName(String name) => switch (name) {
      'comms' => NexusPorts.comms,
      'remote' => NexusPorts.remote,
      'media' => NexusPorts.media,
      'guard' => NexusPorts.guard,
      'prod' => NexusPorts.prod,
      'automation' => NexusPorts.automation,
      'security' => NexusPorts.sec,
      _ => null,
    };

/// طابور emit قبل جاهزية القناة — سقف 512، الفائض يُسقط (مرآة عميل الويب).
class EmitQueue {
  static const int cap = 512;
  final List<({String event, List<dynamic> args, void Function(dynamic)? ack})> _items = [];
  int get length => _items.length;

  bool add(String event, List<dynamic> args, [void Function(dynamic)? ack]) {
    if (_items.length >= cap) return false;
    _items.add((event: event, args: args, ack: ack));
    return true;
  }

  List<({String event, List<dynamic> args, void Function(dynamic)? ack})> drain() {
    final out = List.of(_items);
    _items.clear();
    return out;
  }
}

/// واجهة سوكِت قناة واحدة — نفس سطح socket_io_client الذي تستعمله الخدمات.
abstract class ChanSocket {
  bool get connected;
  void on(String event, void Function(dynamic) handler);
  void onConnect(void Function(dynamic) handler);
  void onDisconnect(void Function(dynamic) handler);
  void emit(String event, [dynamic data]);
  void emitWithAck(String event, dynamic data, void Function(dynamic) ack);
  void connect();
  void disconnect();
  void clearListeners();
}

/// فتح قناة جسر: gateway → القناة الموحدة 3012، direct → الجسر القديم حرفيًا.
ChanSocket chanSocket({
  required String host,
  required int port,
  required String mode, // gateway | direct
  required int bridgePort,
  String? pairToken,
}) {
  final name = channelNameForPort(bridgePort);
  if (mode == 'gateway' && name != null) {
    final transport = _UnifiedTransport.acquire(host, port, pairToken);
    return _UnifiedChanSocket(transport, name);
  }
  return _DirectChanSocket(host, bridgePort);
}

/// مسار direct القديم كما هو: اتصال socket.io مباشر بمنفذ الجسر.
class _DirectChanSocket implements ChanSocket {
  final sio.Socket _socket;
  _DirectChanSocket(String host, int bridgePort)
      : _socket = sio.io(
          'http://$host:$bridgePort',
          sio.OptionBuilder()
              .enableReconnection()
              .setReconnectionDelay(2000)
              .setReconnectionDelayMax(15000)
              .setTimeout(Timeouts.socketConnect.inMilliseconds)
              .build(),
        );

  @override
  bool get connected => _socket.connected;
  @override
  void on(String event, void Function(dynamic) handler) => _socket.on(event, handler);
  @override
  void onConnect(void Function(dynamic) handler) => _socket.onConnect(handler);
  @override
  void onDisconnect(void Function(dynamic) handler) => _socket.onDisconnect(handler);
  @override
  void emit(String event, [dynamic data]) => _socket.emit(event, data);
  @override
  void emitWithAck(String event, dynamic data, void Function(dynamic) ack) =>
      _socket.emitWithAck(event, data, ack: ack);
  @override
  void connect() => _socket.connect();
  @override
  void disconnect() => _socket.disconnect();
  @override
  void clearListeners() => _socket.clearListeners();
}

/// النقل المشترك الواحد لكل نقطة نهاية بوابة داخل عملية الواجهة.
/// الخدمة الخلفية Kotlin تحمل نقلها المشترك الخاص بها — اتصالان خارجيان
/// للهاتف كله بدل اتصال لكل جسر في كل عملية.
class _UnifiedTransport {
  static final Map<String, _UnifiedTransport> _pool = {};

  static _UnifiedTransport acquire(String host, int port, String? pairToken) {
    // المفتاح في الذاكرة فقط ولا يُسجَّل — الرمز جزء منه كي لا يختلط اقترانان.
    final key = '$host:$port:${pairToken ?? ''}';
    return _pool.putIfAbsent(key, () => _UnifiedTransport._(host, port, pairToken, key));
  }

  final String _key;
  final sio.Socket _socket;
  final Map<String, Set<_UnifiedChanSocket>> _facades = {};
  final Set<String> _joined = {};
  final Map<String, Timer> _retryTimers = {};
  final Map<String, int> _retryCount = {};
  bool _transportUp = false;

  _UnifiedTransport._(String host, int port, String? pairToken, this._key)
      : _socket = sio.io(
          'http://$host:$port',
          sio.OptionBuilder()
              .enableReconnection()
              .setReconnectionDelay(2000)
              .setReconnectionDelayMax(15000)
              .setTimeout(Timeouts.socketConnect.inMilliseconds)
              .setQuery({
                'XTransformPort': '${NexusPorts.unified}',
                if (pairToken != null && pairToken.isNotEmpty) 'pair': pairToken,
              })
              .build(),
        ) {
    _socket.onConnect((_) {
      _transportUp = true;
      for (final channel in _facades.keys.toList()) {
        _join(channel);
      }
    });
    _socket.onDisconnect((_) {
      _transportUp = false;
      _joined.clear();
      for (final set in _facades.values) {
        for (final f in set.toList()) {
          f._onTransportDown();
        }
      }
    });
    _socket.on('chan:msg', (raw) {
      final env = decodeEnvelope(raw);
      if (env == null) return;
      final set = _facades[env.channel];
      if (set == null) return;
      for (final f in set.toList()) {
        f._dispatch(env.event, env.args);
      }
    });
    _socket.on('chan:closed', (raw) {
      final channel = raw is Map ? raw['channel'] : null;
      if (channel is String) _onChannelClosed(channel);
    });
    _socket.on('chan:error', (raw) {
      // bridge-unreachable يصل أيضًا كـ ack فاشل عند join — هنا للعلم فقط،
      // إعادة المحاولة يقودها مسار ack/closed كي لا تتضاعف.
    });
    _socket.connect();
  }

  void attach(_UnifiedChanSocket facade) {
    final set = _facades.putIfAbsent(facade.channel, () => {});
    final first = set.isEmpty;
    set.add(facade);
    if (_transportUp && first) _join(facade.channel);
    if (_joined.contains(facade.channel)) facade._onJoined();
  }

  void detach(_UnifiedChanSocket facade) {
    final set = _facades[facade.channel];
    if (set == null) return;
    set.remove(facade);
    if (set.isNotEmpty) return;
    _facades.remove(facade.channel);
    _retryTimers.remove(facade.channel)?.cancel();
    _retryCount.remove(facade.channel);
    if (_joined.remove(facade.channel)) {
      try {
        _socket.emit('chan:leave', {'channel': facade.channel});
      } catch (_) {}
    }
    if (_facades.isEmpty) {
      _pool.remove(_key);
      try {
        _socket.clearListeners();
        _socket.disconnect();
      } catch (_) {}
    }
  }

  void _join(String channel) {
    if (!_transportUp || _joined.contains(channel)) return;
    try {
      _socket.emitWithAck('chan:join', {'channel': channel}, ack: (dynamic res) {
        final ok = res is Map && res['ok'] == true;
        if (ok) {
          _joined.add(channel);
          _retryCount.remove(channel);
          final set = _facades[channel];
          if (set != null) {
            for (final f in set.toList()) {
              f._onJoined();
            }
          }
        } else {
          // محجوب سياسة أو جسر لا يُبلغ: لا connect وهمي — إعادة انضمام
          // بتراجع كما في عميل الويب، والطابور يحتفظ بالرسائل حتى الجاهزية.
          _scheduleRetry(channel);
        }
      });
    } catch (_) {
      _scheduleRetry(channel);
    }
  }

  void _onChannelClosed(String channel) {
    if (!_joined.remove(channel)) return;
    final set = _facades[channel];
    if (set != null) {
      for (final f in set.toList()) {
        f._onTransportDown();
      }
    }
    _scheduleRetry(channel);
  }

  void _scheduleRetry(String channel) {
    if (!_facades.containsKey(channel)) return;
    final count = (_retryCount[channel] ?? 0) + 1;
    _retryCount[channel] = count;
    if (count > 30) return; // سقف مرآة عميل الويب — النقل نفسه يعيد الاتصال
    _retryTimers[channel]?.cancel();
    _retryTimers[channel] = Timer(const Duration(milliseconds: 1200), () => _join(channel));
  }

  bool isJoined(String channel) => _joined.contains(channel);

  void send(String channel, String event, List<dynamic> args, [void Function(dynamic)? ack]) {
    final env = encodeEnvelope(channel, event, args);
    if (env == null) {
      ack?.call({'ok': false, 'error': 'bad-event'});
      return;
    }
    if (ack != null) {
      _socket.emitWithAck('chan:msg', env, ack: ack);
    } else {
      _socket.emit('chan:msg', env);
    }
  }

  void ensureUp() {
    if (!_transportUp) {
      try {
        _socket.connect();
      } catch (_) {}
    }
  }
}

/// واجهة قناة منطقية واحدة فوق النقل المشترك — سجل معالجاتها مستقل،
/// فتنظيف خدمة لا يقتل معالجات خدمة أخرى على القناة نفسها.
class _UnifiedChanSocket implements ChanSocket {
  final _UnifiedTransport _transport;
  final String channel;
  final Map<String, List<void Function(dynamic)>> _handlers = {};
  final List<void Function(dynamic)> _connectHandlers = [];
  final List<void Function(dynamic)> _disconnectHandlers = [];
  final EmitQueue _queue = EmitQueue();
  bool _ready = false;
  bool _attached = false;
  bool _disposed = false;

  _UnifiedChanSocket(this._transport, this.channel);

  @override
  bool get connected => _ready && _transport.isJoined(channel);

  @override
  void on(String event, void Function(dynamic) handler) {
    _handlers.putIfAbsent(event, () => []).add(handler);
  }

  @override
  void onConnect(void Function(dynamic) handler) {
    _connectHandlers.add(handler);
    if (connected) {
      // معالج سُجّل بعد الجاهزية يُستدعى فورًا (microtask) — مرآة عميل الويب.
      scheduleMicrotask(() {
        if (!_disposed && connected) handler(null);
      });
    }
  }

  @override
  void onDisconnect(void Function(dynamic) handler) => _disconnectHandlers.add(handler);

  @override
  void emit(String event, [dynamic data]) {
    final args = data == null ? <dynamic>[] : <dynamic>[data];
    if (!connected) {
      _queue.add(event, args);
      return;
    }
    _transport.send(channel, event, args);
  }

  @override
  void emitWithAck(String event, dynamic data, void Function(dynamic) ack) {
    final args = <dynamic>[data];
    if (!connected) {
      if (!_queue.add(event, args, ack)) ack({'ok': false, 'error': 'queue-full'});
      return;
    }
    _transport.send(channel, event, args, ack);
  }

  @override
  void connect() {
    if (_disposed) return;
    if (!_attached) {
      _attached = true;
      _transport.attach(this);
    }
    _transport.ensureUp();
  }

  @override
  void disconnect() {
    if (_disposed) return;
    _disposed = true;
    _ready = false;
    if (_attached) {
      _attached = false;
      _transport.detach(this);
    }
  }

  @override
  void clearListeners() {
    _handlers.clear();
    _connectHandlers.clear();
    _disconnectHandlers.clear();
  }

  void _onJoined() {
    if (_disposed) return;
    final wasReady = _ready;
    _ready = true;
    for (final item in _queue.drain()) {
      _transport.send(channel, item.event, item.args, item.ack);
    }
    if (!wasReady) {
      for (final h in List.of(_connectHandlers)) {
        h(null);
      }
    }
  }

  void _onTransportDown() {
    if (_disposed || !_ready) return;
    _ready = false;
    for (final h in List.of(_disconnectHandlers)) {
      h(null);
    }
  }

  void _dispatch(String event, List<dynamic> args) {
    if (_disposed) return;
    final handlers = _handlers[event];
    if (handlers == null) return;
    // دلالات socket.io: وسيط واحد يصل كما هو، وعدة وسائط تصل قائمة —
    // معالجات الخدمات تتعامل مع الشكلين أصلًا (_firstMap/_map).
    final data = args.length == 1 ? args.first : args;
    for (final h in List.of(handlers)) {
      h(data);
    }
  }
}
