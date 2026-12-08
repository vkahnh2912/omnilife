import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'access.dart';
import 'account_methods.dart';
import 'devices.dart';
import 'fleet_map.dart';
import 'features.dart';
import 'preview_api.dart';

const _ink = Color(0xff172722);
const _paper = Color(0xfff6f6f0);
const _green = Color(0xff22543d);
const _muted = Color(0xff56645a);
const _line = Color(0xffdfe4d8);
const _red = Color(0xff8c362e);

void main() => runApp(const OmniLifeApp());

Widget _entry(BuildContext context) => AccessPage(
  dashboard: (profile) {
    final dashboard = _Dashboard(profile: profile);
    return profile == null
        ? dashboard
        : TermsGate(profile: profile, onExit: _entry, child: dashboard);
  },
);

class OmniLifeApp extends StatelessWidget {
  const OmniLifeApp({super.key});
  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'OmniLife',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        useMaterial3: true,
        brightness: Brightness.light,
        scaffoldBackgroundColor: _paper,
        colorScheme: ColorScheme.fromSeed(seedColor: _green, surface: _paper),
        navigationBarTheme: const NavigationBarThemeData(
          backgroundColor: Colors.white,
          indicatorColor: Color(0xffddeadd),
        ),
      ),
      home: Builder(builder: _entry),
    );
  }
}

class _Dashboard extends StatefulWidget {
  const _Dashboard({this.profile});
  final MobileProfile? profile;
  @override
  State<_Dashboard> createState() => _DashboardState();
}

class _DashboardState extends State<_Dashboard> with WidgetsBindingObserver {
  late final _api = PreviewApi(profile: widget.profile);
  bool get _demo => widget.profile == null;
  final _data = <int, Data>{};
  final _loading = <int>{};
  Timer? _timer;
  var _screen = 0;
  bool _working = false;
  bool _offline = false;
  bool _sessionEnding = false;
  final _gps = TripGps();
  bool _gpsActive = false;
  String? _gpsMessage;
  String? _gpsTrip;

  @override
  void initState() {
    super.initState();
    _screen = switch (widget.profile?.role) {
      AppRole.parent => 2,
      AppRole.driver => 1,
      _ => 0,
    };
    WidgetsBinding.instance.addObserver(this);
    unawaited(_refresh());
    _startPolling();
    final setupVehicle = widget.profile?.account.assignedVehicleId;
    if (widget.profile?.role == AppRole.driver && setupVehicle != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && ModalRoute.of(context)?.isCurrent == true) {
          _openCamera(initialVehicle: setupVehicle);
        }
      });
    }
  }

  void _startPolling() {
    _timer?.cancel();
    _timer = Timer.periodic(
      const Duration(seconds: 4),
      (_) => unawaited(_refresh()),
    );
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      unawaited(_refresh());
      _startPolling();
    } else {
      _timer?.cancel();
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _timer?.cancel();
    unawaited(_gps.stop());
    _api.close();
    super.dispose();
  }

  Future<void> _refresh() async {
    if (_sessionEnding) return;
    final index = _screen;
    if (!_loading.add(index)) return;
    try {
      final result = await switch (index) {
        0 => _api.fleet(),
        1 => _api.driver(),
        _ => _api.home(),
      };
      if (mounted) {
        setState(() {
          _data[index] = result;
          if (index == 1 && _gpsTrip != null && result['id'] != _gpsTrip) {
            unawaited(_gps.stop());
            _gpsTrip = null;
            _gpsActive = false;
          }
          if (_screen == index) _offline = false;
        });
      }
    } catch (error) {
      if (mounted && !_demo && error is ApiFailure && error.status == 401) {
        if (!_sessionEnding) {
          _sessionEnding = true;
          await StoredLogin.clear();
          _returnToLogin('Phiên đã hết hạn. Vui lòng đăng nhập lại.');
        }
      } else if (mounted && _screen == index) {
        setState(() => _offline = true);
      }
    } finally {
      _loading.remove(index);
    }
  }

  Future<void> _action(Future<void> Function() work, String success) async {
    if (_working) return;
    setState(() => _working = true);
    try {
      await work();
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(success)));
      }
      await _refresh();
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(uiError(error))));
      }
    } finally {
      if (mounted) setState(() => _working = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final current = _data[_screen];
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle.dark.copyWith(
        systemNavigationBarColor: Colors.white,
      ),
      child: Scaffold(
        body: SafeArea(
          bottom: false,
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 690),
              child: Column(
                children: [
                  Padding(
                    padding: const EdgeInsets.fromLTRB(20, 8, 20, 9),
                    child: Row(
                      children: [
                        Container(
                          width: 36,
                          height: 36,
                          decoration: BoxDecoration(
                            color: _green,
                            borderRadius: BorderRadius.circular(11),
                          ),
                          child: const Icon(
                            Icons.radar_rounded,
                            color: Colors.white,
                            size: 23,
                          ),
                        ),
                        const SizedBox(width: 9),
                        const Text(
                          'OmniLife',
                          style: TextStyle(
                            color: _ink,
                            fontSize: 20,
                            fontWeight: FontWeight.w800,
                            letterSpacing: -.5,
                          ),
                        ),
                        const Spacer(),
                        _Badge(
                          label: widget.profile?.role.label ?? 'BẢN XEM THỬ',
                          background: const Color(0xffe9ece4),
                          foreground: _muted,
                        ),
                        if (_demo)
                          IconButton(
                            onPressed: () => Navigator.of(context).maybePop(),
                            icon: const Icon(Icons.arrow_back_rounded),
                            tooltip: 'Về đăng nhập',
                          )
                        else ...[
                          IconButton(
                            tooltip: 'Tài khoản',
                            icon: const Icon(Icons.manage_accounts_outlined),
                            onPressed: () => Navigator.of(context).push(
                              MaterialPageRoute<void>(
                                builder: (_) => AccountMethodsPage(
                                  profile: widget.profile!,
                                ),
                              ),
                            ),
                          ),
                          IconButton(
                            onPressed: _signOut,
                            icon: const Icon(Icons.logout_rounded),
                            tooltip: 'Đăng xuất',
                          ),
                        ],
                      ],
                    ),
                  ),
                  if (_offline)
                    Padding(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 20,
                        vertical: 3,
                      ),
                      child: Row(
                        children: [
                          const Icon(
                            Icons.cloud_off_outlined,
                            size: 17,
                            color: _red,
                          ),
                          const SizedBox(width: 8),
                          const Expanded(
                            child: Text(
                              'Gián đoạn kết nối OmniLife',
                              style: TextStyle(color: _red, fontSize: 13),
                            ),
                          ),
                          TextButton(
                            onPressed: _refresh,
                            child: const Text('Thử lại'),
                          ),
                        ],
                      ),
                    ),
                  Expanded(
                    child: current == null
                        ? Center(
                            child: _offline
                                ? const Text(
                                    'Đang chờ dữ liệu từ máy chủ.',
                                    style: TextStyle(color: _muted),
                                  )
                                : const CircularProgressIndicator(),
                          )
                        : RefreshIndicator(
                            onRefresh: _refresh,
                            child: ListView(
                              key: PageStorageKey<int>(_screen),
                              physics: const AlwaysScrollableScrollPhysics(),
                              padding: const EdgeInsets.fromLTRB(20, 8, 20, 18),
                              children: switch (_screen) {
                                0 => _fleet(current),
                                1 => _driver(current),
                                _ => _family(current),
                              },
                            ),
                          ),
                  ),
                ],
              ),
            ),
          ),
        ),
        bottomNavigationBar: !_demo
            ? null
            : NavigationBar(
                height: 66,
                selectedIndex: _screen,
                onDestinationSelected: (index) {
                  setState(() {
                    _screen = index;
                    _offline = false;
                  });
                  unawaited(_refresh());
                },
                destinations: const [
                  NavigationDestination(
                    icon: Icon(Icons.map_outlined),
                    selectedIcon: Icon(Icons.map_rounded),
                    label: 'Đội xe',
                  ),
                  NavigationDestination(
                    icon: Icon(Icons.local_shipping_outlined),
                    selectedIcon: Icon(Icons.local_shipping_rounded),
                    label: 'Tài xế',
                  ),
                  NavigationDestination(
                    icon: Icon(Icons.home_outlined),
                    selectedIcon: Icon(Icons.home_rounded),
                    label: 'Gia đình',
                  ),
                ],
              ),
      ),
    );
  }

  Future<void> _signOut() async {
    if (_sessionEnding) return;
    _sessionEnding = true;
    await _gps.stop();
    try {
      await GoogleAccess.signOut();
    } catch (_) {}
    try {
      await PhonePush.unregister(_api);
    } catch (_) {}
    try {
      await _api.signOut();
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Máy chủ chưa nhận được yêu cầu thu hồi phiên.'),
          ),
        );
      }
    }
    _returnToLogin();
  }

  void _returnToLogin([String? message]) {
    if (!mounted) return;
    if (message != null) {
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(message)));
    }
    Navigator.of(context).pushAndRemoveUntil(
      MaterialPageRoute<void>(builder: _entry),
      (_) => false,
    );
  }

  void _openCamera({String? initialVehicle}) {
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => DevicesPage(
          profile: widget.profile!,
          initialVehicleId: initialVehicle,
        ),
      ),
    );
  }

  Widget _cameraLink() {
    final signed = widget.profile!;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _Panel(
          child: ListTile(
            leading: const Icon(Icons.videocam_outlined, color: _green),
            title: Text(
              signed.role == AppRole.parent
                  ? 'Camera gia đình'
                  : 'Camera hành trình',
              style: const TextStyle(fontWeight: FontWeight.w800, color: _ink),
            ),
            subtitle: const Text('Quét QR, ghép thiết bị hoặc xem camera'),
            trailing: const Icon(Icons.chevron_right),
            onTap: _openCamera,
          ),
        ),
        const SizedBox(height: 6),
        Wrap(
          spacing: 8,
          children: [
            OutlinedButton.icon(
              onPressed: () => Navigator.of(context).push(
                MaterialPageRoute<void>(
                  builder: (_) => InboxPage(profile: signed, api: _api),
                ),
              ),
              icon: const Icon(Icons.chat_bubble_outline),
              label: Text(
                signed.role == AppRole.parent ? 'Tin nhắn' : 'Thông báo',
              ),
            ),
            TextButton.icon(
              onPressed: () => Navigator.of(context).push(
                MaterialPageRoute<void>(builder: (_) => SetupGuide(api: _api)),
              ),
              icon: const Icon(Icons.help_outline),
              label: const Text('Hướng dẫn và điều khoản'),
            ),
          ],
        ),
      ],
    );
  }

  Future<void> _toggleGps(String id) async {
    if (_gpsActive) {
      await _gps.stop();
      if (mounted) {
        setState(() {
          _gpsActive = false;
          _gpsTrip = null;
          _gpsMessage = null;
        });
      }
      return;
    }
    try {
      await _gps.start(_api, id, (error) {
        if (mounted) setState(() => _gpsMessage = error);
      });
      if (!mounted) {
        await _gps.stop();
        return;
      }
      setState(() {
        _gpsActive = true;
        _gpsTrip = id;
        _gpsMessage = null;
      });
    } catch (error) {
      if (mounted) setState(() => _gpsMessage = uiError(error));
    }
  }

  List<Widget> _fleet(Data data) {
    final vehicles = asList(data['vehicles']);
    final alerts = vehicles.where((car) => car['alert'] != null).length;
    final rests = vehicles
        .where(
          (car) => asData(asData(car['trip'])['stop'])['status'] == 'resting',
        )
        .length;
    final ordered = [...vehicles]
      ..sort(
        (a, b) =>
            (b['alert'] != null ? 1 : 0).compareTo(a['alert'] != null ? 1 : 0),
      );
    return [
      _heading(
        _demo ? 'Bản đồ đội xe' : word(widget.profile!.workspace['name']),
        'Theo dõi chuyến đi và xử lý cảnh báo.',
      ),
      if (!_demo) ...[
        const SizedBox(height: 12),
        FilledButton.icon(
          onPressed: () async {
            await Navigator.of(context).push(
              MaterialPageRoute<void>(
                builder: (_) =>
                    FleetSetupPage(profile: widget.profile!, startAdding: true),
              ),
            );
            if (mounted) await _refresh();
          },
          icon: const Icon(Icons.add_rounded),
          label: const Text('Thêm xe và cấp tài khoản'),
        ),
        const SizedBox(height: 8),
        _cameraLink(),
        const SizedBox(height: 6),
        OutlinedButton.icon(
          onPressed: () async {
            await Navigator.of(context).push(
              MaterialPageRoute<void>(
                builder: (_) => FleetSetupPage(profile: widget.profile!),
              ),
            );
            if (mounted) await _refresh();
          },
          icon: const Icon(Icons.manage_accounts_outlined),
          label: const Text('Quản lý xe và tài xế'),
        ),
      ],
      const SizedBox(height: 15),
      Row(
        children: [
          Expanded(
            child: _Metric(value: '${vehicles.length}', label: 'Tổng số xe'),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: _Metric(
              value: '$alerts',
              label: 'Cảnh báo',
              foreground: _red,
              background: const Color(0xffffeee7),
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: _Metric(value: '$rests', label: 'Đang nghỉ'),
          ),
        ],
      ),
      const SizedBox(height: 14),
      if (_demo) FleetMap(vehicles: vehicles, onVehicle: _vehicleDetails),
      const SizedBox(height: 16),
      Row(
        children: [
          const Expanded(
            child: Text(
              'Danh sách xe',
              style: TextStyle(
                color: _ink,
                fontSize: 19,
                fontWeight: FontWeight.w800,
              ),
            ),
          ),
          if (!_offline && _demo)
            const _Badge(
              label: 'GPS mô phỏng',
              background: Color(0xffe4ebdf),
              foreground: _green,
            ),
        ],
      ),
      const SizedBox(height: 8),
      if (ordered.isEmpty)
        _caption('Chưa có xe. Chọn Thêm xe và cấp tài khoản để bắt đầu.'),
      for (final car in ordered)
        Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: _Panel(
            child: ListTile(
              onTap: () => _vehicleDetails(car),
              contentPadding: const EdgeInsets.symmetric(horizontal: 12),
              dense: true,
              minTileHeight: 64,
              leading: _tileIcon(
                car['alert'] != null
                    ? Icons.notifications_active_outlined
                    : Icons.local_shipping_outlined,
                color: car['alert'] != null ? _red : _green,
              ),
              title: Text(
                word(car['plate']),
                style: const TextStyle(
                  color: _ink,
                  fontWeight: FontWeight.w800,
                  fontSize: 15,
                ),
              ),
              subtitle: Text(
                word(car['driverName']),
                style: const TextStyle(color: _muted, fontSize: 12),
              ),
              trailing: _Badge(
                label: _vehicleStatus(car),
                background: car['alert'] != null
                    ? const Color(0xffffeee7)
                    : const Color(0xffe6eee0),
                foreground: car['alert'] != null ? _red : _green,
              ),
            ),
          ),
        ),
    ];
  }

  Future<void> _vehicleDetails(Data car) async {
    final trip = asData(car['trip']);
    final stop = asData(trip['stop']);
    final speed = asData(trip['position'])['speedKmh'];
    await showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (sheet) => SafeArea(
        top: false,
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(20, 1, 20, 20),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              _heading(
                word(car['plate']),
                word(car['driverName']),
                compact: true,
              ),
              const SizedBox(height: 11),
              _Badge(
                label: _vehicleStatus(car),
                background: const Color(0xffebe9da),
                foreground: _ink,
              ),
              const SizedBox(height: 12),
              Row(
                children: [
                  Expanded(
                    child: _Metric(
                      value: speed == null
                          ? '—'
                          : '${decimal(speed).round()} km/h',
                      label: 'Tốc độ',
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: _Metric(
                      value: _km(trip['distanceKm']),
                      label: 'Trong chuyến',
                    ),
                  ),
                ],
              ),
              if (stop.isNotEmpty) ...[
                const SizedBox(height: 8),
                _Metric(
                  value: _km(stop['distanceSinceRequestKm']),
                  label: 'Đi thêm sau yêu cầu dừng',
                ),
              ],
              const SizedBox(height: 13),
              _caption(
                trip['positionFresh'] == true
                    ? 'GPS cập nhật lúc ${_time(asData(trip['position'])['observedAt'])}'
                    : 'Vị trí cuối lúc ${_time(asData(trip['position'])['observedAt'])}',
              ),
              const SizedBox(height: 13),
              SizedBox(
                width: double.infinity,
                child: FilledButton.icon(
                  onPressed:
                      _working ||
                          car['active'] != true ||
                          [
                            'pending',
                            'resting',
                            'rest_elapsed',
                          ].contains(stop['status'])
                      ? null
                      : () {
                          Navigator.pop(sheet);
                          unawaited(
                            _action(
                              () => _api.requestStop(word(trip['id'])),
                              'Đã gửi yêu cầu dừng an toàn.',
                            ),
                          );
                        },
                  icon: const Icon(Icons.pause_circle_outline_rounded),
                  label: const Text('Yêu cầu dừng an toàn'),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  List<Widget> _driver(Data trip) {
    final stop = asData(trip['stop']);
    final pending = stop['status'] == 'pending';
    final resting = ['resting', 'rest_elapsed'].contains(stop['status']);
    final isStill = trip['movement'] == 'stationary';
    final speed = asData(trip['position'])['speedKmh'];
    final speedLabel = trip['positionFresh'] == true && speed != null
        ? '${decimal(speed).round()}'
        : '—';
    return [
      _heading(
        'Góc tài xế',
        _demo
            ? 'Xe 51C-123.45 · Nguyễn Văn Minh'
            : word(widget.profile!.account.user['name']),
      ),
      if (!_demo) ...[
        const SizedBox(height: 12),
        _cameraLink(),
        if (trip['id'] == null) ...[
          const SizedBox(height: 10),
          _caption(
            asList(trip['vehicles']).isEmpty
                ? 'Chờ quản lý phân công xe.'
                : 'Chọn xe để mở chuyến.',
          ),
          for (final vehicle in asList(trip['vehicles']))
            OutlinedButton.icon(
              onPressed: _working
                  ? null
                  : () => _action(() async {
                      await _api.action(
                        'POST',
                        '/trips',
                        payload: {'vehicleId': vehicle['id']},
                      );
                    }, 'Đã mở chuyến.'),
              icon: const Icon(Icons.play_circle_outline),
              label: Text('Bắt đầu xe ${word(vehicle['plate'])}'),
            ),
        ] else if (trip['displayPlate'] != null) ...[
          const SizedBox(height: 9),
          _caption('Xe ${word(trip['displayPlate'])}'),
        ],
      ],
      if (!_demo && trip['id'] != null) ...[
        const SizedBox(height: 10),
        FilledButton.icon(
          onPressed: () => _toggleGps(word(trip['id'])),
          icon: Icon(
            _gpsActive ? Icons.location_off_outlined : Icons.my_location,
          ),
          label: Text(_gpsActive ? 'Tắt định vị' : 'Bật định vị trong chuyến'),
        ),
        if (_gpsMessage != null) _caption(_gpsMessage!),
        if (_gpsActive && _gpsMessage == null)
          _caption('Đang gửi vị trí cho quản lý đội xe.'),
        if (trip['movement'] != 'moving')
          TextButton(
            onPressed: _working
                ? null
                : () => _action(() async {
                    await _api.action('POST', '/trips/${word(trip['id'])}/end');
                    await _gps.stop();
                    if (mounted) {
                      setState(() {
                        _gpsActive = false;
                        _gpsTrip = null;
                      });
                    }
                  }, 'Đã kết thúc chuyến.'),
            child: const Text('Kết thúc chuyến'),
          ),
      ],
      const SizedBox(height: 18),
      Container(
        padding: const EdgeInsets.all(20),
        decoration: BoxDecoration(
          color: const Color(0xff173328),
          borderRadius: BorderRadius.circular(22),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Tốc độ hiện tại',
              style: TextStyle(
                color: Color(0xffd3e5d8),
                fontWeight: FontWeight.w600,
              ),
            ),
            Row(
              crossAxisAlignment: CrossAxisAlignment.baseline,
              textBaseline: TextBaseline.alphabetic,
              children: [
                Text(
                  speedLabel,
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 66,
                    height: 1.15,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                const SizedBox(width: 8),
                const Text(
                  'km/h',
                  style: TextStyle(color: Color(0xffd3e5d8), fontSize: 20),
                ),
              ],
            ),
            Text(
              'Quãng đường chuyến  ${_km(trip['distanceKm'])}',
              style: const TextStyle(color: Color(0xffdce9dd)),
            ),
          ],
        ),
      ),
      const SizedBox(height: 15),
      _Panel(
        child: Padding(
          padding: const EdgeInsets.all(15),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  _tileIcon(Icons.local_parking_rounded),
                  const SizedBox(width: 11),
                  Expanded(
                    child: Text(
                      pending
                          ? 'Yêu cầu dừng an toàn'
                          : resting
                          ? 'Giờ nghỉ'
                          : 'Trạng thái theo dõi',
                      style: const TextStyle(
                        fontWeight: FontWeight.w800,
                        color: _ink,
                        fontSize: 17,
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              _caption(
                pending
                    ? (isStill
                          ? 'GPS cho thấy xe đang đứng yên.'
                          : 'Hãy chọn nơi đỗ an toàn. Đang chờ xe đứng yên.')
                    : resting
                    ? 'Giờ nghỉ đến ${_time(stop['restUntil'])}.'
                    : 'Sự kiện và GPS của chuyến được cập nhật từ thiết bị.',
              ),
              if (pending || resting) ...[
                const SizedBox(height: 10),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton(
                    onPressed: !isStill || _working
                        ? null
                        : () => _action(
                            () => _api.driverAction(
                              word(trip['id']),
                              word(stop['id']),
                              pending ? 'confirm' : 'resume',
                            ),
                            pending
                                ? 'Đã bắt đầu tính giờ nghỉ.'
                                : 'Đã bắt đầu theo dõi lại.',
                          ),
                    child: Text(
                      pending ? 'Tôi đã đỗ an toàn' : 'Bắt đầu theo dõi lại',
                    ),
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    ];
  }

  List<Widget> _family(Data state) {
    final events = asList(state['events'])
        .where((item) => item['type'] != 'device.camera_check')
        .toList();
    return [
      _heading('Góc học', 'Xem yêu cầu của con và hoạt động tại bàn học.'),
      if (!_demo) ...[const SizedBox(height: 12), _cameraLink()],
      const SizedBox(height: 16),
      Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: const Color(0xff173328),
          borderRadius: BorderRadius.circular(20),
        ),
        child: Row(
          children: [
            const Icon(
              Icons.videocam_outlined,
              color: Color(0xffbbdebf),
              size: 31,
            ),
            const SizedBox(width: 13),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'Camera bàn học',
                    style: TextStyle(
                      color: Colors.white,
                      fontSize: 18,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  const SizedBox(height: 3),
                  Text(
                    _demo
                        ? 'Nhà của Minh'
                        : word(widget.profile!.workspace['name']),
                    style: const TextStyle(color: Color(0xffd6e5d9)),
                  ),
                ],
              ),
            ),
            if (_demo)
              const _Badge(
                label: 'MÔ PHỎNG',
                background: Color(0xffdcead7),
                foreground: _green,
              ),
          ],
        ),
      ),
      const SizedBox(height: 17),
      const Text(
        'Hoạt động gần đây',
        style: TextStyle(
          color: _ink,
          fontSize: 19,
          fontWeight: FontWeight.w800,
        ),
      ),
      const SizedBox(height: 9),
      for (final item in events)
        if (item['type'] != 'study.permission_decided') ...[
          _familyEvent(item),
          const SizedBox(height: 8),
        ],
      if (events.isEmpty) _caption('Chưa có sự kiện trong phiên học.'),
    ];
  }

  Widget _familyEvent(Data item) {
    final permission = asData(item['permission']);
    final pending = permission['status'] == 'pending';
    final minutes = asData(item['detail'])['minutes'] ?? 5;
    return _Panel(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                _tileIcon(
                  permission.isNotEmpty
                      ? Icons.record_voice_over_outlined
                      : Icons.phone_android_outlined,
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        eventTitle(word(item['type'])),
                        style: const TextStyle(
                          fontWeight: FontWeight.w800,
                          color: _ink,
                          fontSize: 16,
                        ),
                      ),
                      const SizedBox(height: 3),
                      _caption(
                        permission.isNotEmpty
                            ? '“Con xin bố mẹ cho con tra bài $minutes phút ạ.”'
                            : 'Camera ghi nhận lúc ${_time(item['observedAt'])}.',
                      ),
                    ],
                  ),
                ),
              ],
            ),
            if (pending) ...[
              const SizedBox(height: 12),
              Wrap(
                spacing: 8,
                runSpacing: 5,
                children: [
                  FilledButton(
                    onPressed: _working
                        ? null
                        : () => _action(
                            () => _api.decide(word(item['id']), true),
                            'Đã cho phép tra bài.',
                          ),
                    child: Text('Duyệt $minutes phút'),
                  ),
                  OutlinedButton(
                    onPressed: _working
                        ? null
                        : () => _action(
                            () => _api.decide(word(item['id']), false),
                            'Đã phản hồi yêu cầu.',
                          ),
                    child: const Text('Từ chối'),
                  ),
                ],
              ),
            ] else if (permission.isNotEmpty) ...[
              const SizedBox(height: 10),
              _Badge(
                label: permission['status'] == 'approved'
                    ? 'Đã duyệt'
                    : 'Đã từ chối',
                background: const Color(0xffe7eddf),
                foreground: _green,
              ),
            ],
          ],
        ),
      ),
    );
  }
}

String _vehicleStatus(Data car) {
  final trip = asData(car['trip']);
  final stop = asData(trip['stop']);
  if (car['active'] != true) return 'Chưa có chuyến';
  if (trip['positionFresh'] != true) return 'Mất GPS';
  if (stop['status'] == 'pending') return 'Chờ xác nhận';
  if (stop['status'] == 'resting') return 'Đang nghỉ';
  if (stop['status'] == 'rest_elapsed') return 'Hết giờ nghỉ';
  if (car['alert'] != null) return 'Cảnh báo';
  if (trip['movement'] == 'stationary') return 'Đứng yên';
  return trip['movement'] == 'moving' ? 'Đang chạy' : 'Đang xác định';
}

String _time(Object? stamp) {
  if (stamp is! int) return '—';
  final date = DateTime.fromMillisecondsSinceEpoch(stamp);
  return '${date.hour.toString().padLeft(2, '0')}:${date.minute.toString().padLeft(2, '0')}';
}

String _km(Object? value) =>
    '${decimal(value).toStringAsFixed(2).replaceAll('.', ',')} km';

Widget _heading(String title, String description, {bool compact = false}) =>
    Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          title,
          style: TextStyle(
            color: _ink,
            fontSize: compact ? 29 : 34,
            fontWeight: FontWeight.w800,
            height: 1.12,
            letterSpacing: -1.1,
          ),
        ),
        const SizedBox(height: 5),
        _caption(description),
      ],
    );

Widget _caption(String value) => Text(
  value,
  style: const TextStyle(color: _muted, fontSize: 13, height: 1.35),
);

Widget _tileIcon(IconData icon, {Color color = _green}) => Container(
  width: 38,
  height: 38,
  alignment: Alignment.center,
  decoration: BoxDecoration(
    color: color == _red ? const Color(0xffffeee7) : const Color(0xffe9eee1),
    borderRadius: BorderRadius.circular(10),
  ),
  child: Icon(icon, size: 20, color: color),
);

class _Panel extends StatelessWidget {
  const _Panel({required this.child});
  final Widget child;
  @override
  Widget build(BuildContext context) => Material(
    color: Colors.white,
    shape: RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(15),
      side: const BorderSide(color: _line),
    ),
    clipBehavior: Clip.antiAlias,
    child: child,
  );
}

class _Metric extends StatelessWidget {
  const _Metric({
    required this.value,
    required this.label,
    this.background = Colors.white,
    this.foreground = _ink,
  });
  final String value;
  final String label;
  final Color background;
  final Color foreground;
  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 10),
    decoration: BoxDecoration(
      color: background,
      border: Border.all(color: _line),
      borderRadius: BorderRadius.circular(14),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          value,
          style: TextStyle(
            color: foreground,
            fontSize: 21,
            fontWeight: FontWeight.w800,
            height: 1.1,
          ),
        ),
        const SizedBox(height: 4),
        Text(label, style: const TextStyle(color: _muted, fontSize: 12)),
      ],
    ),
  );
}

class _Badge extends StatelessWidget {
  const _Badge({
    required this.label,
    required this.background,
    required this.foreground,
  });
  final String label;
  final Color background;
  final Color foreground;
  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 5),
    decoration: BoxDecoration(
      color: background,
      borderRadius: BorderRadius.circular(20),
    ),
    child: Text(
      label,
      style: TextStyle(
        color: foreground,
        fontWeight: FontWeight.w700,
        fontSize: 10,
      ),
    ),
  );
}
