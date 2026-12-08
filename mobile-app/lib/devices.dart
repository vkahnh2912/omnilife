import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'access.dart';
import 'features.dart';
import 'preview_api.dart';

class DevicesPage extends StatefulWidget {
  const DevicesPage({super.key, required this.profile, this.initialVehicleId});
  final MobileProfile profile;
  final String? initialVehicleId;
  @override
  State<DevicesPage> createState() => _DevicesPageState();
}

class _DevicesPageState extends State<DevicesPage> {
  late final _api = PreviewApi(profile: widget.profile);
  final _label = TextEditingController();
  Timer? _timer;
  List<Data> _devices = [];
  List<Data> _vehicles = [];
  String? _vehicle;
  String _kind = 'driver_camera';
  bool _loaded = false;
  bool _syncing = false;
  bool _issuing = false;
  String? _error;

  bool get _family => widget.profile.role == AppRole.parent;
  @override
  void initState() {
    super.initState();
    _vehicle = widget.initialVehicleId;
    _label.text = _family ? 'Camera bàn học' : 'Camera cabin';
    unawaited(_load());
    _timer = Timer.periodic(const Duration(seconds: 6), (_) {
      if (mounted && ModalRoute.of(context)?.isCurrent == true) {
        unawaited(_load());
      }
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    _api.close();
    _label.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    if (_syncing) return;
    _syncing = true;
    try {
      final response = await Future.wait([
        _api.action('GET', '/devices'),
        if (!_family) _api.action('GET', '/vehicles'),
      ]);
      if (!mounted) return;
      setState(() {
        _error = null;
        _loaded = true;
        _devices = asList(response.first['devices']);
        _vehicles = _family ? [] : asList(response.last['vehicles']);
        if (!_vehicles.any((car) => car['id'] == _vehicle)) {
          _vehicle = _vehicles.isEmpty ? null : word(_vehicles.first['id']);
        }
      });
    } catch (error) {
      if (mounted) setState(() => _error = uiError(error));
    } finally {
      _syncing = false;
    }
  }

  Future<void> _issue() async {
    final label = _label.text.trim();
    if (label.length < 2) {
      setState(() => _error = 'Nhập tên camera để dễ nhận biết.');
      return;
    }
    setState(() => _issuing = true);
    try {
      final output = await _api.action(
        'POST',
        '/devices',
        payload: {
          'label': label,
          'kind': _family ? 'family_camera' : _kind,
          if (!_family) 'vehicleId': _vehicle,
        },
      );
      if (!mounted) return;
      await _showCode(output);
      await _load();
    } catch (error) {
      if (mounted) setState(() => _error = uiError(error));
    } finally {
      if (mounted) setState(() => _issuing = false);
    }
  }

  Future<void> _claimCode(String raw) async {
    final match = RegExp(r'^(?:omnilife://camera/)?(omq_[A-Za-z0-9_-]{20,65})$')
        .firstMatch(raw.trim());
    if (match == null) {
      setState(
        () => _error = 'QR của hãng cần bộ kết nối tương thích. Dùng QR OmniLife khi chạy bộ kết nối với RTSP.',
      );
      return;
    }
    final label = _label.text.trim();
    if (label.length < 2) {
      setState(() => _error = 'Điền tên camera trước.');
      return;
    }
    setState(() => _issuing = true);
    try {
      await _api.action(
        'POST',
        '/devices/claim',
        payload: {
          'label': label,
          'code': match[1],
          'kind': _family ? 'family_camera' : _kind,
          if (!_family) 'vehicleId': _vehicle,
        },
      );
      await _load();
    } catch (error) {
      if (mounted) setState(() => _error = uiError(error));
    } finally {
      if (mounted) setState(() => _issuing = false);
    }
  }

  Future<void> _scan() async {
    final result = await scanCameraCode(context);
    if (result != null && mounted) await _claimCode(result);
  }

  Future<void> _enterCameraCode() async {
    var value = '';
    final result = await showDialog<String>(
      context: context,
      builder: (dialog) => AlertDialog(
        title: const Text('Nhập mã trên bộ kết nối'),
        content: TextField(
          onChanged: (text) => value = text,
          autocorrect: false,
          decoration: input(label: 'Mã omq_…'),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialog, value),
            child: const Text('Ghép camera'),
          ),
        ],
      ),
    );
    if (result != null && mounted) await _claimCode(result);
  }

  Future<void> _showCode(Data result) async {
    final code = word(result['code']);
    await showDialog<void>(
      context: context,
      builder: (dialog) => AlertDialog(
        title: const Text('Mã ghép camera'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(word(result['label'])),
            const SizedBox(height: 8),
            SelectableText(
              code,
              style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 17),
            ),
            const SizedBox(height: 12),
            const Text(
              'Mã dùng một lần và có hiệu lực 10 phút. Nhập mã trên máy chạy bộ kết nối camera.',
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialog),
            child: const Text('Đóng'),
          ),
          FilledButton.icon(
            onPressed: () async {
              await Clipboard.setData(ClipboardData(text: code));
              if (dialog.mounted) Navigator.pop(dialog);
              if (mounted) {
                ScaffoldMessenger.of(context).showSnackBar(
                  const SnackBar(content: Text('Đã sao chép mã ghép.')),
                );
              }
            },
            icon: const Icon(Icons.copy_outlined),
            label: const Text('Sao chép'),
          ),
        ],
      ),
    );
  }

  Future<void> _showFrame(Data d) async {
    await showDialog<void>(
      context: context,
      builder: (dialog) => AlertDialog(
        title: Text(word(d['label'])),
        content: FutureBuilder<Uint8List>(
          future: _api.frame(word(d['id'])),
          builder: (_, snapshot) {
            if (snapshot.hasError) return Text(uiError(snapshot.error!));
            if (!snapshot.hasData) {
              return const SizedBox(
                height: 80,
                child: Center(child: CircularProgressIndicator()),
              );
            }
            return ClipRRect(
              borderRadius: BorderRadius.circular(10),
              child: Image.memory(
                snapshot.data!,
                fit: BoxFit.contain,
                semanticLabel: 'Ảnh kiểm tra kết nối camera',
              ),
            );
          },
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialog),
            child: const Text('Đóng'),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final canPair = _loaded && (_family || _vehicle != null);
    return Scaffold(
      appBar: AppBar(
        title: Text(_family ? 'Camera gia đình' : 'Camera hành trình'),
        actions: [
          IconButton(
            onPressed: _load,
            icon: const Icon(Icons.refresh),
            tooltip: 'Cập nhật camera',
          ),
        ],
      ),
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 620),
            child: RefreshIndicator(
              onRefresh: _load,
              child: ListView(
                padding: const EdgeInsets.fromLTRB(20, 10, 20, 24),
                physics: const AlwaysScrollableScrollPhysics(),
                children: [
                  Card.filled(
                    child: Padding(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            _family
                                ? 'Gắn camera tại nhà'
                                : 'Gắn camera quay vào tài xế',
                            style: Theme.of(context).textTheme.titleLarge
                                ?.copyWith(fontWeight: FontWeight.w800),
                          ),
                          const SizedBox(height: 7),
                          Text(
                            _family
                                ? 'Dùng camera IP có luồng RTSP. Chạy bộ kết nối trên một máy cùng mạng với camera.'
                                : 'Chọn xe và ghép thiết bị có luồng camera cabin. Đường truyền của thiết bị cần truy cập được backend.',
                          ),
                          TextButton.icon(
                            onPressed: () => Navigator.of(context).push(
                              MaterialPageRoute<void>(
                                builder: (_) => SetupGuide(api: _api),
                              ),
                            ),
                            icon: const Icon(Icons.menu_book_outlined),
                            label: const Text('Hướng dẫn lắp camera'),
                          ),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(height: 12),
                  if (!_family && _vehicles.isNotEmpty) ...[
                    DropdownButtonFormField<String>(
                      key: ValueKey(_vehicle),
                      initialValue: _vehicle,
                      isExpanded: true,
                      decoration: input(label: 'Xe'),
                      items: [
                        for (final car in _vehicles)
                          DropdownMenuItem(
                            value: word(car['id']),
                            child: Text(word(car['plate'])),
                          ),
                      ],
                      onChanged: (value) => setState(() => _vehicle = value),
                    ),
                    const SizedBox(height: 9),
                  ] else if (!_family && _loaded) ...[
                    const Text(
                      'Chưa có xe được cấp quyền. Quản lý cần thêm xe và phân công tài xế trước.',
                    ),
                    const SizedBox(height: 10),
                  ],
                  if (!_family &&
                      widget.profile.role == AppRole.manager &&
                      _vehicles.isNotEmpty) ...[
                    DropdownButtonFormField<String>(
                      initialValue: _kind,
                      decoration: input(label: 'Loại thiết bị'),
                      items: const [
                        DropdownMenuItem(
                          value: 'driver_camera',
                          child: Text('Camera cabin'),
                        ),
                        DropdownMenuItem(
                          value: 'driver_unit',
                          child: Text('Camera cabin và GPS'),
                        ),
                      ],
                      onChanged: (value) {
                        if (value != null) setState(() => _kind = value);
                      },
                    ),
                    const SizedBox(height: 9),
                  ],
                  TextField(
                    controller: _label,
                    decoration: input(
                      label: 'Tên camera',
                      icon: Icons.videocam_outlined,
                    ),
                    textCapitalization: TextCapitalization.sentences,
                  ),
                  const SizedBox(height: 10),
                  FilledButton.icon(
                    onPressed: canPair && !_issuing ? _scan : null,
                    icon: const Icon(Icons.qr_code_scanner),
                    label: const Text('Quét QR camera'),
                  ),
                  OutlinedButton(
                    onPressed: canPair && !_issuing ? _enterCameraCode : null,
                    child: const Text('Nhập mã trên bộ kết nối'),
                  ),
                  FilledButton.icon(
                    onPressed: canPair && !_issuing ? _issue : null,
                    icon: const Icon(Icons.link),
                    label: Text(
                      _issuing ? 'Đang tạo mã…' : 'Tạo mã ghép camera',
                    ),
                  ),
                  const SizedBox(height: 8),
                  const Text(
                    'Sau khi nhập mã và địa chỉ RTSP trên máy chạy bộ kết nối, ảnh kiểm tra sẽ hiện ở đây.',
                  ),
                  if (_error != null) ...[
                    const SizedBox(height: 10),
                    Semantics(
                      liveRegion: true,
                      child: Text(
                        _error!,
                        style: TextStyle(
                          color: Theme.of(context).colorScheme.error,
                        ),
                      ),
                    ),
                  ],
                  const SizedBox(height: 18),
                  Text(
                    'Thiết bị đã thêm',
                    style: Theme.of(context).textTheme.titleLarge,
                  ),
                  const SizedBox(height: 6),
                  if (_loaded && _devices.isEmpty)
                    const Text('Chưa có thiết bị trong nhóm.'),
                  if (!_loaded && _error == null)
                    const LinearProgressIndicator(),
                  for (final d in _devices)
                    Card(
                      child: ListTile(
                        leading: Icon(
                          d['online'] == true
                              ? Icons.videocam_outlined
                              : Icons.videocam_off_outlined,
                        ),
                        title: Text(word(d['label'])),
                        subtitle: Text(
                          d['paired'] != true
                              ? 'Chờ nhập mã ghép'
                              : d['online'] == true
                              ? 'Thiết bị đang kết nối'
                              : 'Đã ghép · chờ tín hiệu camera',
                        ),
                        trailing: d['lastFrameAt'] != null
                            ? IconButton(
                                icon: const Icon(Icons.image_outlined),
                                tooltip: 'Xem ảnh kiểm tra',
                                onPressed: () => _showFrame(d),
                              )
                            : null,
                      ),
                    ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class FleetSetupPage extends StatefulWidget {
  const FleetSetupPage({
    super.key,
    required this.profile,
    this.startAdding = false,
  });
  final MobileProfile profile;
  final bool startAdding;
  @override
  State<FleetSetupPage> createState() => _FleetSetupPageState();
}

class _FleetSetupPageState extends State<FleetSetupPage> {
  late final _api = PreviewApi(profile: widget.profile);
  final _plate = TextEditingController();
  final _name = TextEditingController();
  List<Data> _vehicles = [];
  List<Data> _drivers = [];
  List<Data> _pending = [];
  String? _notice;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    unawaited(_loadInitial());
  }

  Future<void> _loadInitial() async {
    await _run(_refresh);
    if (mounted && widget.startAdding && _notice == null) {
      await _enroll();
    }
  }

  @override
  void dispose() {
    _api.close();
    _plate.dispose();
    _name.dispose();
    super.dispose();
  }

  Future<void> _refresh() async {
    final result = await Future.wait([
      _api.action('GET', '/vehicles'),
      _api.action('GET', '/members'),
      _api.action('GET', '/driver-accounts'),
    ]);
    if (mounted) {
      setState(() {
        _vehicles = asList(result.first['vehicles']);
        _drivers = asList(result[1]['members'])
            .where((user) => user['role'] == 'driver')
            .toList();
        _pending = asList(result[2]['pending']);
      });
    }
  }

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _notice = null;
    });
    try {
      await action();
    } catch (error) {
      if (mounted) setState(() => _notice = uiError(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _enroll() async {
    final waiting = _pending.map((invite) => invite['vehicleId']).toSet();
    final candidate = _vehicles
        .where((car) => car['driverId'] == null && !waiting.contains(car['id']))
        .toList();
    final result = await showDialog<Data>(
      context: context,
      builder: (context) => _FleetEnrollmentDialog(
        unassigned: candidate,
        submit: (data) =>
            _api.action('POST', '/driver-accounts', payload: data),
      ),
    );
    if (!mounted || result == null) return;
    await _showHandoff(result);
    await _run(_refresh);
  }

  Future<void> _showHandoff(Data invite) async {
    if (!mounted) return;
    final car = asData(invite['vehicle']);
    final mail = word(invite['email']);
    final code = word(invite['code']);
    final plate = word(car['plate'], '');
    final handoff = [
      if (plate.isNotEmpty) 'Xe $plate',
      'Email: $mail',
      'Mã đăng nhập lần đầu: $code',
      'Mở OmniLife, nhập email và dán mã vào ô Mật khẩu. Sau đó đặt mật khẩu riêng.',
    ].join('\n');
    await showDialog<void>(
      context: context,
      builder: (dialog) => AlertDialog(
        title: const Text('Bàn giao tài khoản tài xế'),
        content: SelectableText('$handoff\n\nMã dùng một lần trong 24 giờ.'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialog),
            child: const Text('Xong'),
          ),
          FilledButton.icon(
            onPressed: () async {
              await Clipboard.setData(ClipboardData(text: handoff));
              if (!dialog.mounted) return;
              Navigator.pop(dialog);
              if (mounted) {
                ScaffoldMessenger.of(context).showSnackBar(
                  const SnackBar(
                    content: Text('Đã sao chép thông tin bàn giao.'),
                  ),
                );
              }
            },
            icon: const Icon(Icons.copy_outlined),
            label: const Text('Sao chép'),
          ),
        ],
      ),
    );
  }

  Future<void> _manageInvite(Data invite, bool revoke) async {
    if (revoke) {
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (dialog) => AlertDialog(
          title: const Text('Hủy mã tài xế?'),
          content: Text(
            'Mã đã cấp cho ${word(invite['email'])} sẽ hết hiệu lực. Xe vẫn được lưu trong đội.',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialog, false),
              child: const Text('Quay lại'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(dialog, true),
              child: const Text('Hủy mã'),
            ),
          ],
        ),
      );
      if (!mounted || confirmed != true) return;
    }
    await _run(() async {
      final result = await _api.action(
        'POST',
        revoke ? '/driver-accounts/revoke' : '/driver-accounts',
        payload: {
          'email': invite['email'],
          if (!revoke) 'name': invite['name'],
          if (!revoke && invite['vehicleId'] != null)
            'vehicleId': invite['vehicleId'],
        },
      );
      if (!revoke) await _showHandoff(result);
      await _refresh();
    });
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('Quản lý đội xe'),
      actions: [
        IconButton(
          onPressed: _busy ? null : () => _run(_refresh),
          tooltip: 'Cập nhật đội xe',
          icon: const Icon(Icons.refresh),
        ),
      ],
    ),
    body: SafeArea(
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 620),
          child: ListView(
            padding: const EdgeInsets.fromLTRB(20, 10, 20, 22),
            children: [
              Text(
                'Xe và tài xế',
                style: Theme.of(context).textTheme.headlineSmall,
              ),
              const SizedBox(height: 8),
              FilledButton.icon(
                onPressed: _busy ? null : _enroll,
                icon: const Icon(Icons.add_rounded),
                label: const Text('Thêm xe và cấp tài khoản'),
              ),
              OutlinedButton.icon(
                onPressed: _busy
                    ? null
                    : () => _run(() async {
                        final invite = await _api.action(
                          'POST',
                          '/invitations',
                          payload: {'role': 'driver'},
                        );
                        final code = word(invite['code']);
                        if (!context.mounted) return;
                        await showDialog<void>(
                          context: context,
                          builder: (dialog) => AlertDialog(
                            title: const Text('Mã mời tài xế'),
                            content: SelectableText(code),
                            actions: [
                              FilledButton.icon(
                                onPressed: () async {
                                  await Clipboard.setData(
                                    ClipboardData(text: code),
                                  );
                                  if (dialog.mounted) Navigator.pop(dialog);
                                },
                                icon: const Icon(Icons.copy_outlined),
                                label: const Text('Sao chép'),
                              ),
                            ],
                          ),
                        );
                      }),
                icon: const Icon(Icons.person_add_alt_1_outlined),
                label: const Text('Mời tài xế đã có tài khoản'),
              ),
              const SizedBox(height: 12),
              ExpansionTile(
                tilePadding: EdgeInsets.zero,
                title: const Text('Chỉ thêm xe'),
                children: [
                  TextField(
                    controller: _plate,
                    textCapitalization: TextCapitalization.characters,
                    decoration: input(label: 'Biển số xe'),
                  ),
                  const SizedBox(height: 8),
                  TextField(
                    controller: _name,
                    decoration: input(label: 'Tên xe'),
                  ),
                  const SizedBox(height: 8),
                  FilledButton(
                    onPressed: _busy
                        ? null
                        : () => _run(() async {
                            await _api.action(
                              'POST',
                              '/vehicles',
                              payload: {
                                'plate': _plate.text.trim(),
                                'name': _name.text.trim(),
                              },
                            );
                            _plate.clear();
                            _name.clear();
                            await _refresh();
                          }),
                    child: const Text('Lưu xe'),
                  ),
                ],
              ),
              if (_notice != null) ...[
                const SizedBox(height: 8),
                Semantics(liveRegion: true, child: Text(_notice!)),
              ],
              const SizedBox(height: 15),
              if (_pending.isNotEmpty) ...[
                Text(
                  'Chờ tài xế kích hoạt',
                  style: Theme.of(context).textTheme.titleMedium,
                ),
                for (final invite in _pending)
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(word(invite['name'])),
                    subtitle: Text(word(invite['email'])),
                    trailing: PopupMenuButton<bool>(
                      enabled: !_busy,
                      tooltip: 'Tùy chọn mã tài xế',
                      onSelected: (revoke) => _manageInvite(invite, revoke),
                      itemBuilder: (_) => const [
                        PopupMenuItem(value: false, child: Text('Cấp lại mã')),
                        PopupMenuItem(value: true, child: Text('Hủy mã')),
                      ],
                    ),
                  ),
              ],
              Text(
                'Xe trong đội',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 8),
              if (_vehicles.isEmpty && !_busy)
                const Text('Chưa có xe trong đội.'),
              for (final car in _vehicles)
                if (_pending.any((invite) => invite['vehicleId'] == car['id']))
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    leading: const Icon(Icons.local_shipping_outlined),
                    title: Text(word(car['plate'])),
                    subtitle: const Text('Chờ tài xế kích hoạt'),
                  )
                else
                  Padding(
                    padding: const EdgeInsets.only(bottom: 9),
                    child: DropdownButtonFormField<String>(
                      key: ValueKey('${car['id']}-${car['driverId']}'),
                      initialValue: car['driverId'] as String?,
                      isExpanded: true,
                      decoration: input(
                        label: 'Tài xế xe ${word(car['plate'])}',
                      ),
                      hint: const Text('Chưa phân công'),
                      items: [
                        for (final person in _drivers)
                          DropdownMenuItem(
                            value: word(person['id']),
                            child: Text(word(person['name'])),
                          ),
                      ],
                      onChanged: _busy
                          ? null
                          : (value) => _run(() async {
                              await _api.action(
                                'PUT',
                                '/vehicles/${car['id']}/driver',
                                payload: {'driverId': value},
                              );
                              await _refresh();
                            }),
                    ),
                  ),
            ],
          ),
        ),
      ),
    ),
  );
}

class _FleetEnrollmentDialog extends StatefulWidget {
  const _FleetEnrollmentDialog({
    required this.unassigned,
    required this.submit,
  });
  final List<Data> unassigned;
  final Future<Data> Function(Data) submit;

  @override
  State<_FleetEnrollmentDialog> createState() => _FleetEnrollmentState();
}

class _FleetEnrollmentState extends State<_FleetEnrollmentDialog> {
  final _form = GlobalKey<FormState>();
  final _plate = TextEditingController();
  final _vehicleName = TextEditingController();
  final _driverName = TextEditingController();
  final _email = TextEditingController();
  String _vehicle = '';
  String? _error;
  bool _saving = false;

  @override
  void dispose() {
    for (final field in [_plate, _vehicleName, _driverName, _email]) {
      field.dispose();
    }
    super.dispose();
  }

  Future<void> _save() async {
    if (_saving || !_form.currentState!.validate()) return;
    FocusScope.of(context).unfocus();
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final result = await widget.submit({
        'name': _driverName.text.trim(),
        'email': _email.text.trim(),
        if (_vehicle.isEmpty)
          'vehicle': {
            'plate': _plate.text.trim(),
            'name': _vehicleName.text.trim(),
          }
        else
          'vehicleId': _vehicle,
      });
      if (mounted) Navigator.pop(context, result);
    } catch (error) {
      if (mounted) {
        setState(() {
          _saving = false;
          _error = uiError(error);
        });
      }
    }
  }

  Widget _field(
    TextEditingController controller,
    String label,
    String? Function(String?) check, {
    TextInputType? keyboard,
    TextCapitalization capitalization = TextCapitalization.none,
  }) => Padding(
    padding: const EdgeInsets.only(bottom: 10),
    child: TextFormField(
      controller: controller,
      decoration: input(label: label),
      validator: check,
      keyboardType: keyboard,
      textCapitalization: capitalization,
      enabled: !_saving,
    ),
  );

  String? _nameError(String? value) =>
      (value?.trim().length ?? 0) < 2 ? 'Nhập ít nhất 2 ký tự.' : null;

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: !_saving,
    child: AlertDialog(
      scrollable: true,
      title: const Text('Thêm xe và cấp tài khoản'),
      content: Form(
        key: _form,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text('Tài xế sẽ nhận xe ngay khi kích hoạt bằng mã bạn cấp.'),
            const SizedBox(height: 12),
            if (widget.unassigned.isNotEmpty) ...[
              DropdownButtonFormField<String>(
                initialValue: _vehicle,
                decoration: input(label: 'Xe phân công'),
                isExpanded: true,
                items: [
                  const DropdownMenuItem(
                    value: '',
                    child: Text('Đăng ký xe mới'),
                  ),
                  for (final car in widget.unassigned)
                    DropdownMenuItem(
                      value: word(car['id']),
                      child: Text(word(car['plate'])),
                    ),
                ],
                onChanged: _saving
                    ? null
                    : (value) => setState(() => _vehicle = value ?? ''),
              ),
              const SizedBox(height: 10),
            ],
            if (_vehicle.isEmpty) ...[
              _field(
                _plate,
                'Biển số xe',
                (value) =>
                    RegExp(r'^[A-Za-z0-9.\- ]{4,20}$')
                        .hasMatch(value?.trim() ?? '')
                    ? null
                    : 'Nhập biển số hợp lệ.',
                capitalization: TextCapitalization.characters,
              ),
              _field(_vehicleName, 'Tên xe', _nameError),
            ],
            _field(_driverName, 'Họ tên tài xế', _nameError),
            _field(
              _email,
              'Email tài xế',
              (value) =>
                  RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$')
                      .hasMatch(value?.trim() ?? '')
                  ? null
                  : 'Nhập email hợp lệ.',
              keyboard: TextInputType.emailAddress,
            ),
            if (_error != null)
              Semantics(
                liveRegion: true,
                child: Text(
                  _error!,
                  style: TextStyle(color: Theme.of(context).colorScheme.error),
                ),
              ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: _saving ? null : () => Navigator.pop(context),
          child: const Text('Hủy'),
        ),
        FilledButton(
          onPressed: _saving ? null : _save,
          child: Text(_saving ? 'Đang lưu…' : 'Lưu và cấp mã'),
        ),
      ],
    ),
  );
}
