import 'dart:async';
import 'dart:typed_data';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import 'access.dart';
import 'preview_api.dart';

class TermsGate extends StatefulWidget {
  const TermsGate({
    super.key,
    required this.profile,
    required this.child,
    required this.onExit,
  });
  final MobileProfile profile;
  final Widget child;
  final WidgetBuilder onExit;
  @override
  State<TermsGate> createState() => _TermsGateState();
}

class _TermsGateState extends State<TermsGate> {
  late final _api = PreviewApi(profile: widget.profile);
  late Future<Data> _terms = _api.accountAction('GET', '/terms');
  bool _accepted = false;
  bool _agree = false;
  bool _working = false;
  String? _error;

  @override
  void dispose() {
    _api.close();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => FutureBuilder<Data>(
    future: _terms,
    builder: (context, snapshot) {
      final data = snapshot.data;
      final role = widget.profile.role.apiValue;
      if (_accepted ||
          asList(data?['accepted']).any((entry) => entry['role'] == role)) {
        return widget.child;
      }
      return Scaffold(
        appBar: AppBar(
          title: const Text('Điều khoản sử dụng'),
          leading: IconButton(
            tooltip: 'Về đăng nhập',
            icon: const Icon(Icons.arrow_back),
            onPressed: () async {
              try {
                await _api.signOut();
              } catch (_) {}
              if (context.mounted) {
                Navigator.of(context).pushAndRemoveUntil(
                  MaterialPageRoute<void>(builder: widget.onExit),
                  (_) => false,
                );
              }
            },
          ),
        ),
        body: SafeArea(
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 610),
              child: snapshot.hasError
                  ? TextButton(
                      onPressed: () => setState(
                        () => _terms = _api.accountAction('GET', '/terms'),
                      ),
                      child: const Text('Thử tải lại điều khoản'),
                    )
                  : data == null
                  ? const CircularProgressIndicator()
                  : ListView(
                      padding: const EdgeInsets.all(22),
                      children: [
                        ...termWidgets(context, data),
                        CheckboxListTile(
                          contentPadding: EdgeInsets.zero,
                          controlAffinity: ListTileControlAffinity.leading,
                          value: _agree,
                          onChanged: _working
                              ? null
                              : (value) =>
                                    setState(() => _agree = value == true),
                          title: const Text('Tôi đã đọc và đồng ý'),
                        ),
                        if (_error != null)
                          Text(
                            _error!,
                            style: TextStyle(
                              color: Theme.of(context).colorScheme.error,
                            ),
                          ),
                        FilledButton(
                          onPressed: _agree && !_working
                              ? () async {
                                  setState(() => _working = true);
                                  try {
                                    await _api.accountAction(
                                      'POST',
                                      '/terms/accept',
                                      payload: {
                                        'version': data['version'],
                                        'role': role,
                                      },
                                    );
                                    if (mounted) {
                                      setState(() => _accepted = true);
                                    }
                                  } catch (error) {
                                    if (mounted) {
                                      setState(() => _error = uiError(error));
                                    }
                                  } finally {
                                    if (mounted) {
                                      setState(() => _working = false);
                                    }
                                  }
                                }
                              : null,
                          child: const Text('Đồng ý và vào app'),
                        ),
                      ],
                    ),
            ),
          ),
        ),
      );
    },
  );
}

List<Widget> termWidgets(BuildContext context, Data data) => [
  for (final item in asList(data['sections']))
    Padding(
      padding: const EdgeInsets.only(bottom: 19),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            word(item['title']),
            style: Theme.of(context).textTheme.titleLarge,
          ),
          const SizedBox(height: 6),
          Text(word(item['body'])),
        ],
      ),
    ),
];

class SetupGuide extends StatefulWidget {
  const SetupGuide({super.key, required this.api});
  final PreviewApi api;

  @override
  State<SetupGuide> createState() => _SetupGuideState();
}

class _SetupGuideState extends State<SetupGuide> {
  late Future<List<Data>> _guide = _load();

  Future<List<Data>> _load() => Future.wait([
    widget.api.action('GET', '/camera-guide'),
    widget.api.accountAction('GET', '/terms'),
  ]);

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Hướng dẫn lắp camera')),
    body: SafeArea(
      child: FutureBuilder<List<Data>>(
        future: _guide,
        builder: (context, result) {
          final data = result.data;
          if (result.connectionState == ConnectionState.waiting) {
            return const LinearProgressIndicator();
          }
          if (data == null) {
            return Center(
              child: TextButton(
                onPressed: () => setState(() => _guide = _load()),
                child: const Text('Chưa tải được hướng dẫn. Thử lại'),
              ),
            );
          }
          final steps = asList(data[0]['steps']);
          return Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 680),
              child: ListView(
                padding: const EdgeInsets.all(20),
                children: [
                  Text(
                    word(data[0]['title']),
                    style: Theme.of(context).textTheme.headlineSmall,
                  ),
                  const SizedBox(height: 14),
                  for (final (index, step) in steps.indexed)
                    Card.filled(
                      margin: const EdgeInsets.only(bottom: 10),
                      child: Padding(
                        padding: const EdgeInsets.all(15),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              '${index + 1}. ${word(step['title'])}',
                              style: Theme.of(context).textTheme.titleMedium,
                            ),
                            const SizedBox(height: 5),
                            Text(word(step['body'])),
                            if (step['command'] case final String command)
                              Padding(
                                padding: const EdgeInsets.only(top: 8),
                                child: SelectableText(
                                  command,
                                  style: const TextStyle(
                                    fontFamily: 'monospace',
                                    fontSize: 12,
                                  ),
                                ),
                              ),
                          ],
                        ),
                      ),
                    ),
                  Text(word(data[0]['compatibility'])),
                  const SizedBox(height: 18),
                  Text(
                    'Điều khoản sử dụng',
                    style: Theme.of(context).textTheme.headlineSmall,
                  ),
                  const SizedBox(height: 10),
                  ...termWidgets(context, data[1]),
                ],
              ),
            ),
          );
        },
      ),
    ),
  );
}

Future<String?> scanCameraCode(BuildContext context) =>
    Navigator.of(context)
        .push<String>(MaterialPageRoute(builder: (_) => const _Scan()));

class _Scan extends StatefulWidget {
  const _Scan();
  @override
  State<_Scan> createState() => _ScanState();
}

class _ScanState extends State<_Scan> {
  final _scanner = MobileScannerController(
    formats: const [BarcodeFormat.qrCode],
  );
  bool _captured = false;

  @override
  void dispose() {
    unawaited(_scanner.dispose());
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Quét QR camera')),
    body: MobileScanner(
      controller: _scanner,
      onDetect: (capture) {
        if (_captured) return;
        final value = capture.barcodes
            .where((code) => code.rawValue?.isNotEmpty == true)
            .firstOrNull
            ?.rawValue;
        if (value != null) {
          _captured = true;
          Navigator.pop(context, value);
        }
      },
      errorBuilder: (_, error) => const Center(
        child: Padding(
          padding: EdgeInsets.all(24),
          child: Text(
            'Chưa mở được camera. Cấp quyền camera hoặc quay lại để nhập mã thủ công.',
          ),
        ),
      ),
    ),
    bottomNavigationBar: const SafeArea(
      child: Padding(
        padding: EdgeInsets.all(18),
        child: Text(
          'Đưa QR từ bộ kết nối OmniLife vào khung hình.',
          textAlign: TextAlign.center,
        ),
      ),
    ),
  );
}

class CameraLivePage extends StatefulWidget {
  const CameraLivePage({super.key, required this.api, required this.device});
  final PreviewApi api;
  final Data device;
  @override
  State<CameraLivePage> createState() => _CameraLivePageState();
}

class _CameraLivePageState extends State<CameraLivePage>
    with WidgetsBindingObserver {
  Uint8List? _frame;
  Timer? _timer;
  bool _busy = false;
  DateTime? _last;
  String? _error;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _repeat();
  }

  void _repeat() {
    _timer?.cancel();
    unawaited(_read());
    _timer = Timer.periodic(
      const Duration(milliseconds: 1350),
      (_) => unawaited(_read()),
    );
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _repeat();
    } else {
      _timer?.cancel();
    }
  }

  Future<void> _read() async {
    if (_busy || ModalRoute.of(context)?.isCurrent == false) return;
    _busy = true;
    try {
      final picture = await widget.api.cameraFrame(
        word(widget.device['id']),
        live: true,
      );
      if (mounted) {
        setState(() {
          _error = null;
          if (picture != null) {
            _frame = picture;
            _last = DateTime.now();
          }
        });
      }
    } catch (error) {
      if (mounted) setState(() => _error = uiError(error));
    } finally {
      _busy = false;
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final fresh =
        _last != null && DateTime.now().difference(_last!).inSeconds < 8;
    return Scaffold(
      appBar: AppBar(title: Text(word(widget.device['label']))),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(20),
          children: [
            AspectRatio(
              aspectRatio: 16 / 9,
              child: DecoratedBox(
                decoration: BoxDecoration(
                  color: const Color(0xff143129),
                  borderRadius: BorderRadius.circular(16),
                ),
                child: _frame == null
                    ? const Center(
                        child: Icon(
                          Icons.videocam_outlined,
                          color: Colors.white,
                          size: 42,
                        ),
                      )
                    : ClipRRect(
                        borderRadius: BorderRadius.circular(16),
                        child: Image.memory(
                          _frame!,
                          fit: BoxFit.contain,
                          gaplessPlayback: true,
                        ),
                      ),
              ),
            ),
            const SizedBox(height: 10),
            Text(
              _error ??
                  (fresh
                      ? 'Đang nhận ảnh từ camera'
                      : _frame == null
                      ? 'Đang chờ hình từ bộ kết nối.'
                      : 'Ảnh gần nhất · Tín hiệu đang gián đoạn.'),
            ),
          ],
        ),
      ),
    );
  }
}

const _fcmProject = String.fromEnvironment('OMNI_FCM_PROJECT_ID');
const _fcmKey = String.fromEnvironment('OMNI_FCM_API_KEY');
const _fcmApp = String.fromEnvironment('OMNI_FCM_APP_ID');
const _fcmSender = String.fromEnvironment('OMNI_FCM_SENDER_ID');

class PhonePush {
  static bool get configured =>
      [_fcmProject, _fcmKey, _fcmApp, _fcmSender].every((v) => v.isNotEmpty);
  Future<void> enable(PreviewApi api) async {
    if (!configured) {
      throw StateError(
        'Bản app này cần cấu hình Firebase để nhận thông báo khi đóng app.',
      );
    }
    if (Firebase.apps.isEmpty) {
      await Firebase.initializeApp(
        options: const FirebaseOptions(
          apiKey: _fcmKey,
          appId: _fcmApp,
          messagingSenderId: _fcmSender,
          projectId: _fcmProject,
        ),
      );
    }
    final messaging = FirebaseMessaging.instance;
    final access = await messaging.requestPermission();
    if (access.authorizationStatus == AuthorizationStatus.denied) {
      throw StateError('Cấp quyền thông báo trong cài đặt điện thoại.');
    }
    // FCM HTTP v1 is configured with a registration token for this backend.
    // ignore: deprecated_member_use
    final token = await messaging.getToken();
    if (token == null) throw StateError('Firebase chưa cấp mã nhận thông báo.');
    await api.accountAction('PUT', '/push-token', payload: {'token': token});
    await _refresh?.cancel();
    // ignore: deprecated_member_use
    _refresh = messaging.onTokenRefresh.listen((value) {
      unawaited(
        api
            .accountAction('PUT', '/push-token', payload: {'token': value})
            .then<void>((_) {}, onError: (Object _) {}),
      );
    });
  }

  static StreamSubscription<String>? _refresh;

  static Future<void> unregister(PreviewApi api) async {
    await _refresh?.cancel();
    _refresh = null;
    if (Firebase.apps.isEmpty) return;
    final messaging = FirebaseMessaging.instance;
    // FCM HTTP v1 is configured with a registration token for this backend.
    // ignore: deprecated_member_use
    final token = await messaging.getToken();
    if (token != null) {
      await api.accountAction(
        'DELETE',
        '/push-token',
        payload: {'token': token},
      );
      // ignore: deprecated_member_use
      await messaging.deleteToken();
    }
  }
}

class InboxPage extends StatefulWidget {
  const InboxPage({super.key, required this.profile, required this.api});
  final MobileProfile profile;
  final PreviewApi api;
  @override
  State<InboxPage> createState() => _InboxPageState();
}

class _InboxPageState extends State<InboxPage> {
  final _message = TextEditingController();
  final _push = PhonePush();
  Timer? _timer;
  List<Data> _messages = [];
  List<Data> _events = [];
  List<Data> _notes = [];
  bool _loading = false;
  bool _submitting = false;
  String? _error;
  bool get _family => widget.profile.role == AppRole.parent;

  @override
  void initState() {
    super.initState();
    unawaited(_refresh());
    _timer = Timer.periodic(
      const Duration(seconds: 5),
      (_) => unawaited(_refresh()),
    );
  }

  @override
  void dispose() {
    _timer?.cancel();
    _message.dispose();
    super.dispose();
  }

  Future<void> _refresh() async {
    if (_loading) return;
    _loading = true;
    try {
      final results = await Future.wait([
        widget.api.accountAction('GET', '/notifications'),
        widget.api.action('GET', '/events'),
        if (_family) widget.api.action('GET', '/chat'),
      ]);
      if (mounted) {
        setState(() {
          _notes = asList(results[0]['notifications'])
              .where((n) => n['workspaceId'] == widget.profile.workspace['id'])
              .toList();
          _events = asList(results[1]['events'])
              .where((item) => item['type'] != 'device.camera_check')
              .toList();
          if (_family) _messages = asList(results[2]['messages']);
          _error = null;
        });
      }
    } catch (error) {
      if (mounted) setState(() => _error = uiError(error));
    } finally {
      _loading = false;
    }
  }

  Future<void> _send() async {
    final value = _message.text.trim();
    if (value.isEmpty || _submitting) return;
    setState(() => _submitting = true);
    try {
      await widget.api.action('POST', '/chat', payload: {'body': value});
      if (!mounted) return;
      if (_message.text.trim() == value) _message.clear();
      await _refresh();
    } catch (error) {
      if (mounted) setState(() => _error = uiError(error));
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  Future<void> _enablePush() async {
    try {
      await _push.enable(widget.api);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Đã bật thông báo trên điện thoại.')),
        );
      }
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(uiError(error))));
      }
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: Text(_family ? 'Tin nhắn gia đình' : 'Thông báo'),
      actions: [
        IconButton(
          onPressed: _enablePush,
          icon: const Icon(Icons.notifications_active_outlined),
          tooltip: 'Bật thông báo điện thoại',
        ),
      ],
    ),
    body: SafeArea(
      child: Column(
        children: [
          if (_error != null)
            Padding(padding: const EdgeInsets.all(12), child: Text(_error!)),
          Expanded(
            child: RefreshIndicator(
              onRefresh: _refresh,
              child: ListView(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: const EdgeInsets.symmetric(
                  horizontal: 18,
                  vertical: 8,
                ),
                children: [
                  if (_events.isEmpty && _messages.isEmpty)
                    const ListTile(
                      title: Text('Chưa có thông báo trong nhóm.'),
                    ),
                  for (final event in _events.take(18))
                    Card(
                      child: ListTile(
                        leading: Icon(
                          _notes.any(
                                (n) =>
                                    n['eventId'] == event['id'] &&
                                    n['readAt'] == null,
                              )
                              ? Icons.notifications_active_outlined
                              : Icons.notifications_none,
                        ),
                        title: Text(eventTitle(word(event['type']))),
                        subtitle: Text(formatTime(event['observedAt'])),
                        onTap: () => showEvent(event),
                      ),
                    ),
                  for (final message in _messages)
                    ListTile(
                      leading: const Icon(Icons.chat_bubble_outline),
                      title: Text(word(message['body'])),
                      subtitle: Text(
                        '${word(message['senderName'], 'Camera')} · ${formatTime(message['at'])}',
                      ),
                    ),
                ],
              ),
            ),
          ),
          if (_family)
            Padding(
              padding: const EdgeInsets.all(12),
              child: Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _message,
                      maxLength: 1000,
                      decoration: input(label: 'Nhắn cho gia đình')
                          .copyWith(counterText: ''),
                    ),
                  ),
                  const SizedBox(width: 8),
                  IconButton.filled(
                    onPressed: _submitting ? null : _send,
                    icon: const Icon(Icons.send_outlined),
                    tooltip: 'Gửi tin',
                  ),
                ],
              ),
            ),
        ],
      ),
    ),
  );

  Future<void> showEvent(Data event) async {
    final notification = _notes
        .where((n) => n['eventId'] == event['id'])
        .firstOrNull;
    if (notification != null && notification['readAt'] == null) {
      try {
        await widget.api.accountAction(
          'POST',
          '/notifications/${notification['id']}/read',
        );
      } catch (_) {}
    }
    if (!mounted) return;
    final attachment = event['photoPath'];
    final preview = attachment is String
        ? widget.api.eventPhoto(attachment)
        : null;
    await showDialog<void>(
      context: context,
      builder: (_) => AlertDialog(
        title: Text(eventTitle(word(event['type']))),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(formatTime(event['observedAt'])),
            if (preview != null)
              FutureBuilder<Uint8List>(
                future: preview,
                builder: (_, data) => data.hasError
                    ? const Text('Ảnh đã hết hạn hoặc chưa tải được.')
                    : data.hasData
                    ? Image.memory(data.data!)
                    : const LinearProgressIndicator(),
              ),
          ],
        ),
        actions: [
          if (asData(event['permission'])['status'] == 'pending')
            for (final allow in [false, true])
              TextButton(
                onPressed: () async {
                  try {
                    await widget.api.decide(word(event['id']), allow);
                    if (mounted) Navigator.of(context).pop();
                  } catch (error) {
                    if (mounted) {
                      ScaffoldMessenger.of(
                        context,
                      ).showSnackBar(SnackBar(content: Text(uiError(error))));
                    }
                  }
                },
                child: Text(allow ? 'Cho phép' : 'Từ chối'),
              ),
        ],
      ),
    );
    await _refresh();
  }
}

String formatTime(Object? value) {
  if (value is! int) return '—';
  final point = DateTime.fromMillisecondsSinceEpoch(value);
  String pad(int n) => n.toString().padLeft(2, '0');
  return '${pad(point.hour)}:${pad(point.minute)} · ${pad(point.day)}/${pad(point.month)}';
}

String eventTitle(String type) => switch (type) {
  'study.permission_phone' => 'Con xin dùng điện thoại tra bài',
  'study.permission_away' => 'Con xin ra ngoài',
  'study.phone_detected' => 'Có điện thoại trong vùng học',
  'study.left' => 'Đã rời vùng học',
  'study.returned' => 'Đã quay lại vùng học',
  'study.permission_decided' => 'Bố mẹ đã phản hồi',
  'study.permission_recorded_phone' => 'Góc học đã cho phép tra bài',
  'study.permission_recorded_away' => 'Góc học đã cho phép ra ngoài',
  'driver.warning' => 'Camera ghi nhận dấu hiệu buồn ngủ',
  'driver.stop_requested' => 'Yêu cầu dừng an toàn',
  'driver.rest_started' => 'Tài xế xác nhận đã đỗ',
  'driver.rest_resumed' => 'Đã tiếp tục theo dõi',
  'driver.continued_after_request' => 'Xe vẫn di chuyển sau yêu cầu dừng',
  'driver.rest_interrupted' => 'Xe di chuyển khi giờ nghỉ còn lại',
  'driver.camera_lost' || 'study.camera_lost' => 'Camera mất tín hiệu',
  'driver.camera_restored' ||
  'study.camera_restored' => 'Camera đã có tín hiệu',
  'driver.trip_started' => 'Bắt đầu chuyến',
  'driver.trip_ended' => 'Kết thúc chuyến',
  _ => 'Cập nhật OmniLife',
};

class TripGps {
  StreamSubscription<Position>? _subscription;
  bool _sending = false;

  Future<void> start(
    PreviewApi api,
    String tripId,
    ValueChanged<String?> status,
  ) async {
    if (_subscription != null) return;
    if (!await Geolocator.isLocationServiceEnabled()) {
      throw StateError('Bật định vị của điện thoại rồi thử lại.');
    }
    var permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied) {
      permission = await Geolocator.requestPermission();
    }
    if (permission == LocationPermission.denied ||
        permission == LocationPermission.deniedForever) {
      throw StateError(
        'Cho phép OmniLife dùng vị trí trong cài đặt điện thoại.',
      );
    }
    _subscription =
        Geolocator.getPositionStream(
          locationSettings: AndroidSettings(
            accuracy: LocationAccuracy.high,
            intervalDuration: const Duration(seconds: 5),
            foregroundNotificationConfig: const ForegroundNotificationConfig(
              notificationTitle: 'OmniLife đang ghi vị trí chuyến',
              notificationText:
                  'Mở OmniLife để tắt định vị hoặc kết thúc chuyến.',
              enableWakeLock: false,
            ),
          ),
        ).listen((position) {
          if (_sending) return;
          _sending = true;
          final sample = position.timestamp.millisecondsSinceEpoch;
          unawaited(
            api
                .action(
                  'POST',
                  '/trips/$tripId/location',
                  payload: {
                    'lat': position.latitude,
                    'lon': position.longitude,
                    'observedAt': sample,
                    'accuracyM': position.accuracy,
                    if (position.speed >= 0 && position.speed <= 97)
                      'speedKmh': position.speed * 3.6,
                    if (position.speedAccuracy >= 0 &&
                        position.speedAccuracy <= 97)
                      'speedAccuracyKmh': position.speedAccuracy * 3.6,
                  },
                )
                .then<void>(
                  (_) => status(null),
                  onError: (Object error) => status(uiError(error)),
                )
                .whenComplete(() => _sending = false),
          );
        }, onError: (Object error) => status('Định vị đang gián đoạn.'));
  }

  Future<void> stop() async {
    final current = _subscription;
    _subscription = null;
    await current?.cancel();
  }
}
