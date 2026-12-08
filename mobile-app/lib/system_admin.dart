import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import 'preview_api.dart';

const _forest = Color(0xff183e32);
const _green = Color(0xff397b61);
const _sage = Color(0xff9bae80);
const _amber = Color(0xffc27a30);
const _red = Color(0xffa2453d);
const _line = Color(0xffdce4da);
const _muted = Color(0xff53665a);

int _count(Data data, String key) => (data[key] as num?)?.toInt() ?? 0;

String _role(Data data) => switch (data['role']) {
  'parent' => 'Bố mẹ',
  'manager' => 'Chủ đội xe',
  'driver' => 'Tài xế',
  _ => 'Chưa gán vai trò',
};

String _date(String value) {
  final date = DateTime.tryParse(value);
  return date == null ? '—' : '${date.day}/${date.month}';
}

class SystemAdminPage extends StatefulWidget {
  const SystemAdminPage({
    super.key,
    required this.token,
    required this.username,
  });

  final String token, username;

  @override
  State<SystemAdminPage> createState() => _SystemAdminPageState();
}

class _SystemAdminPageState extends State<SystemAdminPage> {
  final _api = PreviewApi();
  final _search = TextEditingController();
  final _workspaceSearch = TextEditingController();
  late Future<Data> _accounts;
  Future<Data>? _stats;
  Future<Data>? _workspaces;
  int _section = 0, _days = 7, _page = 1;
  int _workspacePage = 1;
  bool _driver = false, _leaving = false, _revoked = false;
  bool _revokingUser = false;
  String _filter = '', _roleFilter = '';
  String _workspaceKind = '', _workspaceQuery = '';

  @override
  void initState() {
    super.initState();
    _accounts = _accountList();
  }

  Future<Data> _get(String path) async {
    try {
      return await _api.systemAdmin('GET', path, token: widget.token);
    } on ApiFailure catch (error) {
      if (error.status == 401 && mounted && !_leaving) {
        _leaving = true;
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Phiên quản trị đã hết hạn.')),
        );
        Navigator.of(context).popUntil((route) => route.isFirst);
      }
      rethrow;
    }
  }

  Future<Data> _accountList() => _get(
    Uri(
      path: 'accounts',
      queryParameters: {'q': _filter, 'role': _roleFilter, 'page': '$_page'},
    ).toString(),
  );

  Future<Data> _analysis() => _get('analytics?days=$_days');
  Future<Data> _workspaceList() => _get(
    Uri(
      path: 'workspaces',
      queryParameters: {
        'kind': _workspaceKind,
        'q': _workspaceQuery,
        'page': '$_workspacePage',
      },
    ).toString(),
  );

  void _openWorkspacePage(int page) => setState(() {
    _workspacePage = page;
    _workspaceQuery = _workspaceSearch.text.trim();
    _workspaces = _workspaceList();
  });

  void _refresh() {
    setState(() {
      if (_section == 0) {
        _accounts = _accountList();
      } else if (_section == 1) {
        _workspaces = _workspaceList();
      } else {
        _stats = _analysis();
      }
    });
  }

  Future<void> _revoke() async {
    if (_revoked) return;
    _revoked = true;
    try {
      await _api.systemAdmin('POST', 'logout', token: widget.token);
    } catch (_) {}
  }

  Future<void> _signOut() async {
    if (_leaving) return;
    setState(() => _leaving = true);
    await _revoke();
    if (mounted) Navigator.of(context).pop();
  }

  @override
  void dispose() {
    _search.dispose();
    _workspaceSearch.dispose();
    unawaited(_revoke().whenComplete(_api.close));
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      automaticallyImplyLeading: false,
      backgroundColor: _forest,
      foregroundColor: Colors.white,
      title: const Text('Quản trị OmniLife'),
      actions: [
        IconButton(
          onPressed: _refresh,
          tooltip: 'Làm mới',
          icon: const Icon(Icons.refresh_rounded),
        ),
        IconButton(
          onPressed: _leaving ? null : _signOut,
          tooltip: 'Đăng xuất quản trị',
          icon: const Icon(Icons.logout_rounded),
        ),
      ],
    ),
    body: SafeArea(
      bottom: false,
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 720),
          child: FutureBuilder<Data>(
            future: switch (_section) {
              0 => _accounts,
              1 => _workspaces,
              _ => _stats,
            },
            builder: (context, snapshot) {
              final body = snapshot.data;
              return ListView(
                key: PageStorageKey(_section),
                padding: const EdgeInsets.fromLTRB(18, 18, 18, 24),
                children: [
                  if (_section == 0)
                    ..._accountHeader()
                  else if (_section == 1)
                    ..._workspaceHeader()
                  else
                    ..._analysisHeader(),
                  if (snapshot.connectionState == ConnectionState.waiting)
                    const Padding(
                      padding: EdgeInsets.symmetric(vertical: 15),
                      child: LinearProgressIndicator(),
                    )
                  else if (snapshot.hasError)
                    _Card(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(uiError(snapshot.error!)),
                          TextButton(
                            onPressed: _refresh,
                            child: const Text('Thử lại'),
                          ),
                        ],
                      ),
                    ),
                  if (body != null &&
                      snapshot.connectionState == ConnectionState.done &&
                      !snapshot.hasError)
                    if (_section == 0)
                      ..._directory(body)
                    else if (_section == 1)
                      ..._workspaceDirectory(body)
                    else
                      _Insights(
                        key: ValueKey((_days, _driver)),
                        data: body,
                        driver: _driver,
                      ),
                ],
              );
            },
          ),
        ),
      ),
    ),
    bottomNavigationBar: NavigationBar(
      selectedIndex: _section,
      onDestinationSelected: (next) => setState(() {
        _section = next;
        if (next == 1) _workspaces ??= _workspaceList();
        if (next == 2) _stats ??= _analysis();
      }),
      destinations: const [
        NavigationDestination(
          icon: Icon(Icons.groups_outlined),
          label: 'Tài khoản',
        ),
        NavigationDestination(
          icon: Icon(Icons.hub_outlined),
          label: 'Nhóm & thiết bị',
        ),
        NavigationDestination(
          icon: Icon(Icons.insights_outlined),
          label: 'Phân tích',
        ),
      ],
    ),
  );

  List<Widget> _workspaceHeader() => [
    const _Header('Nhóm và thiết bị', 'Gia đình, đội xe và kết nối camera'),
    const SizedBox(height: 12),
    SearchBar(
      controller: _workspaceSearch,
      hintText: 'Tìm nhóm hoặc chủ nhóm',
      leading: const Icon(Icons.search_rounded),
      onSubmitted: (_) => _openWorkspacePage(1),
      trailing: [
        IconButton(
          onPressed: () => _openWorkspacePage(1),
          tooltip: 'Tìm nhóm',
          icon: const Icon(Icons.arrow_forward_rounded),
        ),
      ],
    ),
    DropdownButton<String>(
      value: _workspaceKind,
      isExpanded: true,
      items: const [
        DropdownMenuItem(value: '', child: Text('Tất cả nhóm')),
        DropdownMenuItem(value: 'family', child: Text('Gia đình')),
        DropdownMenuItem(value: 'fleet', child: Text('Đội xe')),
      ],
      onChanged: (kind) {
        _workspaceKind = kind ?? '';
        _openWorkspacePage(1);
      },
    ),
  ];

  List<Widget> _workspaceDirectory(Data data) {
    final summary = asData(data['summary']);
    final groups = asList(data['groups']);
    final page = _count(data, 'page');
    final pages = _count(data, 'pages');
    return [
      _Metrics([
        ('Gia đình', '${_count(summary, 'families')}', _forest),
        ('Đội xe', '${_count(summary, 'fleets')}', _forest),
        ('Xe', '${_count(summary, 'vehicles')}', _green),
        ('Thiết bị online', '${_count(summary, 'online')}', _green),
      ]),
      const SizedBox(height: 12),
      if (groups.isEmpty)
        const _Card(child: Text('Không tìm thấy nhóm phù hợp.')),
      for (final group in groups)
        _Card(
          child: ListTile(
            contentPadding: EdgeInsets.zero,
            leading: Icon(
              group['kind'] == 'fleet'
                  ? Icons.local_shipping_outlined
                  : Icons.home_outlined,
            ),
            title: Text(word(group['name'])),
            subtitle: Text(
              '${word(group['owner'])} · ${_count(group, 'members')} thành viên\n'
              '${_count(group, 'online')}/${_count(group, 'devices')} thiết bị online',
            ),
            trailing: const Icon(Icons.chevron_right_rounded),
            onTap: () => _showWorkspace(group),
          ),
        ),
      if (pages > 1)
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            TextButton(
              onPressed: page > 1 ? () => _openWorkspacePage(page - 1) : null,
              child: const Text('Trước'),
            ),
            Text('$page / $pages'),
            TextButton(
              onPressed: page < pages
                  ? () => _openWorkspacePage(page + 1)
                  : null,
              child: const Text('Tiếp'),
            ),
          ],
        ),
    ];
  }

  void _showWorkspace(Data group) {
    final request = _get(
      'workspaces/${Uri.encodeComponent(word(group['id']))}',
    );
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: FutureBuilder<Data>(
          future: request,
          builder: (context, snapshot) {
            final data = asData(snapshot.data);
            final fleet = group['kind'] == 'fleet';
            return ListView(
              padding: const EdgeInsets.fromLTRB(18, 0, 18, 20),
              shrinkWrap: true,
              children: [
                _Header(word(group['name']), fleet ? 'Đội xe' : 'Gia đình'),
                if (snapshot.hasError)
                  Text(uiError(snapshot.error!))
                else if (data.isEmpty)
                  const LinearProgressIndicator()
                else ...[
                  _workspaceSection(
                    'Thành viên',
                    asList(data['members']).map(
                      (member) => '${word(member['name'])} · ${_role(member)}',
                    ),
                  ),
                  if (fleet)
                    _workspaceSection(
                      'Xe',
                      asList(data['vehicles']).map(
                        (vehicle) =>
                            '${word(vehicle['plate'])} · ${word(vehicle['driver'], 'Chưa phân tài xế')}',
                      ),
                    ),
                  _workspaceSection(
                    'Thiết bị',
                    asList(data['devices']).map((device) {
                      final state = switch (device['status']) {
                        'online' => 'Đang trực tuyến',
                        'waiting' => 'Chờ ghép',
                        _ => 'Mất tín hiệu',
                      };
                      return [
                        device['label'],
                        device['plate'],
                        state,
                      ].whereType<String>().join(' · ');
                    }),
                  ),
                  if (data['truncated'] == true)
                    const Text('Hiển thị tối đa 100 mục mỗi loại.'),
                ],
              ],
            );
          },
        ),
      ),
    );
  }

  Widget _workspaceSection(String title, Iterable<String> entries) => Padding(
    padding: const EdgeInsets.only(top: 12),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(title, style: Theme.of(context).textTheme.titleMedium),
        if (entries.isEmpty) const Text('Chưa có dữ liệu.'),
        for (final entry in entries) Text(entry),
      ],
    ),
  );

  List<Widget> _accountHeader() => [
    _Header('Tài khoản đã đăng ký', 'Quản trị viên · ${widget.username}'),
    const SizedBox(height: 14),
    SearchBar(
      controller: _search,
      hintText: 'Tìm tên, email hoặc số điện thoại',
      leading: const Icon(Icons.search_rounded),
      onSubmitted: (_) => _applySearch(),
      trailing: [
        IconButton(
          onPressed: _applySearch,
          tooltip: 'Tìm tài khoản',
          icon: const Icon(Icons.arrow_forward_rounded),
        ),
      ],
    ),
    const SizedBox(height: 8),
    DropdownButton<String>(
      isExpanded: true,
      value: _roleFilter,
      items: const [
        DropdownMenuItem(value: '', child: Text('Tất cả vai trò')),
        DropdownMenuItem(value: 'parent', child: Text('Bố mẹ')),
        DropdownMenuItem(value: 'manager', child: Text('Chủ đội xe')),
        DropdownMenuItem(value: 'driver', child: Text('Tài xế')),
        DropdownMenuItem(value: 'legacy', child: Text('Chưa gán vai trò')),
      ],
      onChanged: (role) {
        _roleFilter = role ?? '';
        _applySearch();
      },
    ),
  ];

  void _applySearch() {
    _filter = _search.text.trim();
    _changePage(1);
  }

  void _changePage(int count) => setState(() {
    _page = count;
    _accounts = _accountList();
  });

  List<Widget> _directory(Data data) {
    final overview = asData(data['summary']);
    final records = asList(data['accounts']);
    final page = _count(data, 'page');
    final pages = _count(data, 'pages');
    return [
      _Metrics([
        ('Tổng tài khoản', '${_count(overview, 'total')}', _forest),
        ('Đăng ký 7 ngày qua', '${_count(overview, 'recent')}', _green),
        ('Đã tham gia nhóm', '${_count(overview, 'inGroup')}', _green),
        ('Mã mời tài xế còn hạn', '${_count(overview, 'waiting')}', _amber),
      ]),
      const SizedBox(height: 13),
      if (records.isEmpty)
        const _Card(child: Text('Không tìm thấy tài khoản phù hợp.')),
      for (final record in records)
        Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: Card(
            margin: EdgeInsets.zero,
            elevation: 0,
            color: Colors.white,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(12),
              side: const BorderSide(color: _line),
            ),
            child: ListTile(
              title: Text(word(record['name'])),
              subtitle: Text(
                '${_role(record)} · ${word(record['email'] ?? record['phone'], 'Chưa gắn liên hệ')}',
              ),
              trailing: const Icon(Icons.chevron_right_rounded),
              onTap: () => _showAccount(record),
            ),
          ),
        ),
      if (pages > 1)
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            TextButton(
              onPressed: page > 1 ? () => _changePage(page - 1) : null,
              child: const Text('Trước'),
            ),
            Text('$page / $pages'),
            TextButton(
              onPressed: page < pages ? () => _changePage(page + 1) : null,
              child: const Text('Tiếp'),
            ),
          ],
        ),
    ];
  }

  void _showAccount(Data record) {
    final id = word(record['id'], '');
    if (id.isEmpty) return;
    final detail = _get('accounts/${Uri.encodeComponent(id)}');
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
          child: FutureBuilder<Data>(
            future: detail,
            builder: (context, snapshot) {
              final values = asData(snapshot.data);
              final user = asData(values['user']);
              final groups = asList(values['groups']);
              final registered = DateTime.fromMillisecondsSinceEpoch(
                _count(user, 'createdAt'),
              ).toLocal();
              return ListView(
                shrinkWrap: true,
                children: [
                  _Header(word(record['name']), _role(record)),
                  const SizedBox(height: 12),
                  if (snapshot.hasError)
                    Text(uiError(snapshot.error!))
                  else if (user.isEmpty)
                    const LinearProgressIndicator()
                  else ...[
                    Text('Email · ${word(user['email'], 'Chưa gắn')}'),
                    Text('Điện thoại · ${word(user['phone'], 'Chưa gắn')}'),
                    Text(
                      'Ngày đăng ký · ${registered.day}/${registered.month}/${registered.year}',
                    ),
                    const Divider(),
                    if (groups.isEmpty) const Text('Chưa tham gia nhóm.'),
                    for (final group in groups)
                      Text('Nhóm · ${word(group['name'])}'),
                    const SizedBox(height: 10),
                    OutlinedButton(
                      onPressed: () =>
                          _revokeUserSessions(context, id, word(user['name'])),
                      child: const Text('Thu hồi phiên đăng nhập'),
                    ),
                  ],
                ],
              );
            },
          ),
        ),
      ),
    );
  }

  Future<void> _revokeUserSessions(
    BuildContext sheet,
    String id,
    String name,
  ) async {
    if (_revokingUser) return;
    final confirm = await showDialog<bool>(
      context: sheet,
      builder: (dialog) => AlertDialog(
        title: const Text('Thu hồi phiên đăng nhập?'),
        content: Text(
          'Các thiết bị đang dùng tài khoản $name sẽ phải đăng nhập lại.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialog, false),
            child: const Text('Quay lại'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dialog, true),
            child: const Text('Thu hồi phiên'),
          ),
        ],
      ),
    );
    if (!mounted || confirm != true || _revokingUser) return;
    _revokingUser = true;
    String message;
    try {
      final result = await _api.systemAdmin(
        'POST',
        'accounts/${Uri.encodeComponent(id)}/revoke-sessions',
        token: widget.token,
      );
      message = 'Đã thu hồi ${_count(result, 'revoked')} phiên.';
    } catch (error) {
      message = uiError(error);
    } finally {
      _revokingUser = false;
    }
    if (mounted) {
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(message)));
    }
  }

  List<Widget> _analysisHeader() => [
    const _Header('Phân tích sự kiện', 'Sự kiện camera và nhật ký đã đồng bộ'),
    const SizedBox(height: 13),
    SegmentedButton<bool>(
      segments: const [
        ButtonSegment(
          value: false,
          label: Text('Góc học'),
          icon: Icon(Icons.school_outlined),
        ),
        ButtonSegment(
          value: true,
          label: Text('Tài xế'),
          icon: Icon(Icons.local_shipping_outlined),
        ),
      ],
      selected: {_driver},
      showSelectedIcon: false,
      onSelectionChanged: (selection) =>
          setState(() => _driver = selection.single),
    ),
    const SizedBox(height: 7),
    Wrap(
      spacing: 8,
      children: [
        for (final days in [7, 14, 30])
          ChoiceChip(
            label: Text('$days ngày'),
            selected: _days == days,
            onSelected: (_) {
              if (_days == days) return;
              setState(() {
                _days = days;
                _stats = _analysis();
              });
            },
          ),
      ],
    ),
    const SizedBox(height: 9),
  ];
}

class _Insights extends StatefulWidget {
  const _Insights({super.key, required this.data, required this.driver});
  final Data data;
  final bool driver;

  @override
  State<_Insights> createState() => _InsightsState();
}

class _InsightsState extends State<_Insights> {
  int? _day;

  @override
  Widget build(BuildContext context) {
    final summary = asData(widget.data['current']);
    final previous = asData(widget.data['previous']);
    final days = asList(widget.data['daily']);
    if (days.isEmpty) {
      return const _Card(child: Text('Chưa có dữ liệu trong kỳ.'));
    }
    final driver = widget.driver;
    final (first, second, labelA, labelB, colorA, colorB) = driver
        ? ('early', 'high', 'Dấu hiệu sớm', 'Cảnh báo cao', _amber, _red)
        : ('phones', 'away', 'Thấy điện thoại', 'Rời vùng học', _green, _sage);
    final a = _count(summary, first);
    final b = _count(summary, second);
    final peak = days.fold(
      1,
      (max, day) =>
          math.max(max, math.max(_count(day, first), _count(day, second))),
    );
    final currentIndex = _day == null ? null : math.min(_day!, days.length - 1);
    final selected = currentIndex == null ? null : days[currentIndex];
    final highShare = a + b == 0 ? '—' : '${(100 * b / (a + b)).round()}%';
    final delta = a + b - _count(previous, first) - _count(previous, second);
    final change = delta == 0 ? '0' : '${delta > 0 ? '+' : '−'}${delta.abs()}';
    final metrics = driver
        ? [
            (labelA, '$a', colorA),
            (labelB, '$b', colorB),
            ('Tỷ lệ cảnh báo cao', highShare, _red),
            ('Đã bắt đầu nghỉ', '${_count(summary, 'rests')}', _forest),
          ]
        : [
            (labelA, '$a', colorA),
            (labelB, '$b', _forest),
            ('Lượt xin phép', '${_count(summary, 'requests')}', _forest),
            ('Lượt quay lại', '${_count(summary, 'returned')}', _green),
          ];

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _Metrics(metrics),
        const SizedBox(height: 12),
        _Card(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                driver ? 'Cảnh báo theo ngày' : 'Sự kiện theo ngày',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 3),
              Text(
                '$change lượt so với cùng độ dài kỳ trước',
                style: const TextStyle(color: _muted, fontSize: 13),
              ),
              const SizedBox(height: 10),
              Wrap(
                spacing: 14,
                runSpacing: 4,
                children: [_Legend(labelA, colorA), _Legend(labelB, colorB)],
              ),
              const SizedBox(height: 12),
              if (a + b == 0)
                const Padding(
                  padding: EdgeInsets.symmetric(vertical: 12),
                  child: Text('Chưa ghi nhận sự kiện thuộc hai nhóm này.'),
                )
              else ...[
                Semantics(
                  label:
                      'Biểu đồ ${days.length} ngày. Chạm cột để xem số liệu theo ngày.',
                  child: SizedBox(
                    height: 105,
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        for (var index = 0; index < days.length; index++)
                          Expanded(
                            child: GestureDetector(
                              behavior: HitTestBehavior.opaque,
                              onTap: () => setState(() => _day = index),
                              child: ColoredBox(
                                color: index == currentIndex
                                    ? const Color(0xffe7efe6)
                                    : Colors.transparent,
                                child: Padding(
                                  padding: EdgeInsets.symmetric(
                                    horizontal: days.length > 14 ? 1 : 3,
                                  ),
                                  child: Row(
                                    children: [
                                      _bar(
                                        _count(days[index], first),
                                        peak,
                                        colorA,
                                      ),
                                      const SizedBox(width: 1),
                                      _bar(
                                        _count(days[index], second),
                                        peak,
                                        colorB,
                                      ),
                                    ],
                                  ),
                                ),
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
                const Divider(height: 1),
                const SizedBox(height: 4),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    for (final day in [
                      days.first,
                      days[days.length ~/ 2],
                      days.last,
                    ])
                      Text(
                        _date(word(day['date'])),
                        style: const TextStyle(fontSize: 12, color: _muted),
                      ),
                  ],
                ),
                const SizedBox(height: 8),
                Text(
                  selected == null
                      ? 'Chạm vào cột để xem một ngày.'
                      : '${_date(word(selected['date']))} · $labelA: ${_count(selected, first)} · $labelB: ${_count(selected, second)}',
                ),
              ],
            ],
          ),
        ),
        const SizedBox(height: 12),
        _Card(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                driver ? 'Theo dõi sau cảnh báo' : 'Xử lý yêu cầu xin phép',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 6),
              if (driver) ...[
                Text(
                  'Xe tiếp tục chạy sau yêu cầu dừng · ${_count(summary, 'continued')} lượt',
                ),
                Text(
                  'Nghỉ bị gián đoạn · ${_count(summary, 'interrupted')} lượt',
                ),
                const SizedBox(height: 5),
                const Text(
                  'Tỷ lệ cảnh báo cao tính trên tổng số cảnh báo đã ghi nhận.',
                  style: TextStyle(color: _muted, fontSize: 13),
                ),
              ] else ...[
                Text('Đã duyệt · ${_count(summary, 'approved')} lượt'),
                Text('Từ chối · ${_count(summary, 'declined')} lượt'),
                const SizedBox(height: 5),
                const Text(
                  'Mỗi chỉ số đếm sự kiện theo thời điểm ghi nhận.',
                  style: TextStyle(color: _muted, fontSize: 13),
                ),
              ],
            ],
          ),
        ),
      ],
    );
  }

  Widget _bar(int count, int peak, Color color) => Expanded(
    child: Align(
      alignment: Alignment.bottomCenter,
      child: FractionallySizedBox(
        heightFactor: count / peak,
        widthFactor: 1,
        child: DecoratedBox(
          decoration: BoxDecoration(
            color: color,
            borderRadius: const BorderRadius.vertical(top: Radius.circular(3)),
          ),
        ),
      ),
    ),
  );
}

class _Header extends StatelessWidget {
  const _Header(this.title, this.description);
  final String title, description;
  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Text(
        title,
        style: Theme.of(context).textTheme.headlineSmall
            ?.copyWith(fontWeight: FontWeight.w700, color: _forest),
      ),
      Text(description, style: const TextStyle(color: _muted)),
    ],
  );
}

class _Card extends StatelessWidget {
  const _Card({required this.child});
  final Widget child;
  @override
  Widget build(BuildContext context) => DecoratedBox(
    decoration: BoxDecoration(
      color: Colors.white,
      borderRadius: BorderRadius.circular(12),
      border: Border.all(color: _line),
    ),
    child: Padding(padding: const EdgeInsets.all(13), child: child),
  );
}

class _Metrics extends StatelessWidget {
  const _Metrics(this.metrics);
  final List<(String, String, Color)> metrics;
  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, constraints) => Wrap(
      spacing: 8,
      runSpacing: 8,
      children: [
        for (final (label, value, color) in metrics)
          SizedBox(
            width: (constraints.maxWidth - 8) / 2,
            child: _Card(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    value,
                    style: TextStyle(
                      fontSize: 27,
                      color: color,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  Text(
                    label,
                    style: const TextStyle(color: _muted, fontSize: 13),
                  ),
                ],
              ),
            ),
          ),
      ],
    ),
  );
}

class _Legend extends StatelessWidget {
  const _Legend(this.label, this.color);
  final String label;
  final Color color;
  @override
  Widget build(BuildContext context) => Row(
    mainAxisSize: MainAxisSize.min,
    children: [
      DecoratedBox(
        decoration: BoxDecoration(
          color: color,
          borderRadius: BorderRadius.circular(2),
        ),
        child: const SizedBox(width: 9, height: 9),
      ),
      const SizedBox(width: 5),
      Text(label, style: const TextStyle(color: _muted, fontSize: 12)),
    ],
  );
}
