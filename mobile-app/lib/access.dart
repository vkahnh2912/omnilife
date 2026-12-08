import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'account_methods.dart';
import 'preview_api.dart';
import 'system_admin.dart';

typedef DashboardBuilder = Widget Function(MobileProfile? profile);

class AccessPage extends StatefulWidget {
  const AccessPage({super.key, required this.dashboard});
  final DashboardBuilder dashboard;
  @override
  State<AccessPage> createState() => _AccessPageState();
}

class _AccessPageState extends State<AccessPage> {
  final _api = PreviewApi();
  final _form = GlobalKey<FormState>();
  final _email = TextEditingController();
  final _password = TextEditingController();
  final _name = TextEditingController();
  final _activationCode = TextEditingController();
  AppRole _role = AppRole.manager;
  bool _signup = false;
  bool get _activating => _signup && _role == AppRole.driver;
  bool get _adminLogin => !_signup && !_email.text.trim().contains('@');
  bool _busy = false;
  bool _showPassword = false;
  bool _handled = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    unawaited(_restore());
  }

  Future<void> _restore() async {
    final saved = await StoredLogin.read();
    if (saved == null || !mounted || _handled) return;
    try {
      final verified = await _api.whoAmI(saved.$1);
      if (mounted &&
          !_handled &&
          _email.text.isEmpty &&
          ModalRoute.of(context)?.isCurrent == true) {
        await _accept(verified, saved.$2, persist: false);
      }
    } on ApiFailure catch (error) {
      if (error.status == 401 && !_handled) await StoredLogin.clear();
    } catch (_) {}
  }

  @override
  void dispose() {
    _api.close();
    _email.dispose();
    _password.dispose();
    _name.dispose();
    _activationCode.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_busy || _form.currentState?.validate() != true) return;
    _handled = true;
    FocusScope.of(context).unfocus();
    final typed = _password.text.trim();
    if (!_signup &&
        !_adminLogin &&
        RegExp(r'^omfa_[a-zA-Z0-9_-]{32}$').hasMatch(typed)) {
      setState(() {
        _role = AppRole.driver;
        _signup = true;
        _showPassword = false;
        _activationCode.text = typed;
        _password.clear();
        _error = null;
      });
      return;
    }
    final role = _role;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final email = _email.text.trim();
      if (_adminLogin) {
        final signed = await _api.systemAdmin(
          'POST',
          'login',
          payload: {'username': email, 'password': _password.text},
        );
        if (!mounted) return;
        _password.clear();
        final token = word(signed['token'], '');
        if (!token.startsWith('omn_')) {
          throw StateError('Phiên quản trị chưa hợp lệ.');
        }
        await Navigator.of(context).push<void>(
          MaterialPageRoute<void>(
            builder: (_) => SystemAdminPage(
              token: token,
              username: word(signed['username'], 'Quản trị'),
            ),
          ),
        );
        return;
      }
      final account = _activating
          ? await _api.activateDriver(
              email,
              _activationCode.text.trim(),
              _password.text,
            )
          : _signup
          ? await _api.signUp(_name.text.trim(), email, _password.text, role)
          : await _api.signIn(email, _password.text);
      if (!mounted) return;
      TextInput.finishAutofillContext();
      _password.clear();
      await _accept(account, role);
    } catch (error) {
      if (mounted) setState(() => _error = uiError(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _accept(
    SignedAccount account,
    AppRole choice, {
    bool persist = true,
  }) async {
    final role =
        AppRole.values
            .where((item) => item.apiValue == account.user['role'])
            .firstOrNull ??
        choice;
    if (persist) await StoredLogin.save(account.token, role);
    if (!mounted) return;
    _handled = true;
    final groups = account.workspaces
        .where((group) => group['role'] == role.apiValue)
        .toList();
    if (groups.length == 1) {
      _open(MobileProfile(account, role, groups.first));
    } else {
      Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) => _WorkspaceAccess(
            account: account,
            role: role,
            dashboard: widget.dashboard,
          ),
        ),
      );
    }
  }

  Future<void> _google() async {
    if (_busy) return;
    _handled = true;
    final role = _role;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final signed = await GoogleAccess.authenticate(
        _api,
        role,
        register: _signup,
      );
      if (signed != null && mounted) await _accept(SignedAccount(signed), role);
    } catch (error) {
      if (mounted) setState(() => _error = uiError(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _phone() async {
    _handled = true;
    final role = _role;
    final signed = await Navigator.of(context).push<Data>(
      MaterialPageRoute<Data>(
        builder: (_) => PhoneAccessPage(role: role, register: _signup),
      ),
    );
    if (signed != null && mounted) await _accept(SignedAccount(signed), role);
  }

  Future<void> _recover() async {
    _handled = true;
    final changed = await Navigator.of(context).push<bool>(
      MaterialPageRoute<bool>(
        builder: (_) => PasswordRecoveryPage(email: _email.text.trim()),
      ),
    );
    if (changed == true && mounted) {
      _password.clear();
      setState(() {
        _signup = false;
        _error = null;
      });
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Đã đặt lại mật khẩu. Hãy đăng nhập lại.'),
        ),
      );
    }
  }

  void _open(MobileProfile profile) {
    Navigator.of(context).pushReplacement(
      MaterialPageRoute<void>(builder: (_) => widget.dashboard(profile)),
    );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 490),
            child: ListView(
              padding: const EdgeInsets.fromLTRB(22, 18, 22, 20),
              children: [
                Row(
                  children: [
                    Container(
                      width: 39,
                      height: 39,
                      decoration: BoxDecoration(
                        color: const Color(0xff22543d),
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: const Icon(
                        Icons.radar_rounded,
                        color: Colors.white,
                        size: 24,
                      ),
                    ),
                    const SizedBox(width: 10),
                    Text(
                      'OmniLife',
                      style: theme.textTheme.titleLarge?.copyWith(
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 27),
                Text(
                  _activating
                      ? 'Kích hoạt tài xế'
                      : _signup
                      ? 'Tạo tài khoản'
                      : 'Đăng nhập',
                  style: theme.textTheme.displaySmall?.copyWith(
                    fontWeight: FontWeight.w800,
                    letterSpacing: -1.1,
                  ),
                ),
                const SizedBox(height: 5),
                Text(
                  _signup
                      ? 'Chọn vai trò để tạo tài khoản.'
                      : 'Tài khoản đã có sẽ mở đúng vai trò đã cấp.',
                ),
                const SizedBox(height: 15),
                Wrap(
                  spacing: 7,
                  runSpacing: 4,
                  children: [
                    for (final role in AppRole.values)
                      ChoiceChip(
                        showCheckmark: false,
                        avatar: Icon(switch (role) {
                          AppRole.manager =>
                            Icons.admin_panel_settings_outlined,
                          AppRole.parent => Icons.home_outlined,
                          AppRole.driver => Icons.local_shipping_outlined,
                        }, size: 19),
                        label: Text(role.label),
                        selected: _role == role,
                        onSelected: !_busy
                            ? (_) => setState(() {
                                _role = role;
                                _error = null;
                              })
                            : null,
                      ),
                  ],
                ),
                const SizedBox(height: 17),
                AutofillGroup(
                  child: Form(
                    key: _form,
                    child: Column(
                      children: [
                        if (_activating) ...[
                          const Align(
                            alignment: Alignment.centerLeft,
                            child: Text(
                              'Dùng mã quản lý cấp và đặt mật khẩu riêng cho lần đăng nhập sau.',
                            ),
                          ),
                          const SizedBox(height: 8),
                          TextFormField(
                            controller: _activationCode,
                            autocorrect: false,
                            decoration: input(label: 'Mã kích hoạt tài xế'),
                            validator: (v) => (v?.trim().length ?? 0) < 20
                                ? 'Dán đầy đủ mã kích hoạt.'
                                : null,
                          ),
                          const SizedBox(height: 10),
                        ],
                        if (_signup && !_activating) ...[
                          TextFormField(
                            controller: _name,
                            textInputAction: TextInputAction.next,
                            autofillHints: const [AutofillHints.name],
                            decoration: input(
                              label: 'Họ và tên',
                              icon: Icons.person_outline,
                            ),
                            validator: (value) =>
                                (value?.trim().length ?? 0) < 2
                                ? 'Nhập họ và tên.'
                                : null,
                          ),
                          const SizedBox(height: 10),
                        ],
                        TextFormField(
                          controller: _email,
                          textInputAction: TextInputAction.next,
                          keyboardType: TextInputType.emailAddress,
                          autocorrect: false,
                          autofillHints: const [
                            AutofillHints.username,
                            AutofillHints.email,
                          ],
                          decoration: input(
                            label: _signup
                                ? 'Email'
                                : 'Email hoặc tên đăng nhập',
                            icon: Icons.mail_outline,
                          ),
                          validator: (value) {
                            final entered = value?.trim() ?? '';
                            if (entered.contains('@')) return null;
                            if (_signup) return 'Nhập địa chỉ email.';
                            return RegExp(r'^[a-zA-Z0-9_.-]{3,40}$')
                                    .hasMatch(entered)
                                ? null
                                : 'Nhập email hoặc tên đăng nhập.';
                          },
                        ),
                        const SizedBox(height: 10),
                        TextFormField(
                          controller: _password,
                          obscureText: !_showPassword,
                          textInputAction: TextInputAction.done,
                          onFieldSubmitted: (_) => _submit(),
                          autofillHints: [
                            _signup
                                ? AutofillHints.newPassword
                                : AutofillHints.password,
                          ],
                          decoration:
                              input(
                                label: _activating
                                    ? 'Mật khẩu mới'
                                    : 'Mật khẩu',
                                icon: Icons.lock_outline,
                              ).copyWith(
                                suffixIcon: IconButton(
                                  tooltip: _showPassword
                                      ? 'Ẩn mật khẩu'
                                      : 'Hiện mật khẩu',
                                  onPressed: () => setState(
                                    () => _showPassword = !_showPassword,
                                  ),
                                  icon: Icon(
                                    _showPassword
                                        ? Icons.visibility_off_outlined
                                        : Icons.visibility_outlined,
                                  ),
                                ),
                              ),
                          validator: (value) {
                            final length = value?.length ?? 0;
                            final minimum = _adminLogin ? 6 : 10;
                            return length < minimum || length > 128
                                ? 'Mật khẩu cần từ $minimum đến 128 ký tự.'
                                : null;
                          },
                        ),
                        if (_error != null) ...[
                          const SizedBox(height: 11),
                          Align(
                            alignment: Alignment.centerLeft,
                            child: Semantics(
                              liveRegion: true,
                              child: Text(
                                _error!,
                                style: TextStyle(
                                  color: theme.colorScheme.error,
                                ),
                              ),
                            ),
                          ),
                        ],
                        const SizedBox(height: 16),
                        SizedBox(
                          width: double.infinity,
                          child: FilledButton(
                            onPressed: _busy ? null : _submit,
                            child: Text(
                              _busy
                                  ? 'Đang xử lý…'
                                  : _signup
                                  ? (_activating
                                        ? 'Kích hoạt tài khoản'
                                        : 'Tạo tài khoản')
                                  : 'Đăng nhập',
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
                TextButton(
                  onPressed: _busy
                      ? null
                      : () => setState(() {
                          _signup = !_signup;
                          _error = null;
                        }),
                  child: Text(
                    _signup
                        ? 'Đã có tài khoản? Đăng nhập'
                        : _role == AppRole.driver
                        ? 'Có mã quản lý cấp? Kích hoạt'
                        : 'Chưa có tài khoản? Đăng ký',
                  ),
                ),
                if (!_signup)
                  Align(
                    alignment: Alignment.centerRight,
                    child: TextButton(
                      onPressed: _busy ? null : _recover,
                      child: const Text('Quên mật khẩu?'),
                    ),
                  ),
                if (!_activating) ...[
                  const SizedBox(height: 7),
                  const Divider(),
                  const SizedBox(height: 7),
                  OutlinedButton(
                    onPressed: _busy ? null : _google,
                    style: OutlinedButton.styleFrom(
                      backgroundColor: Colors.white,
                      foregroundColor: const Color(0xFF1F1F1F),
                      side: const BorderSide(color: Color(0xFF747775)),
                      padding: const EdgeInsets.symmetric(
                        horizontal: 12,
                        vertical: 10,
                      ),
                      textStyle: const TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Image.asset(
                          'assets/google-g.png',
                          width: 18,
                          height: 18,
                          excludeFromSemantics: true,
                        ),
                        const SizedBox(width: 10),
                        Flexible(
                          child: Text(
                            _signup
                                ? 'Đăng ký với Google'
                                : 'Đăng nhập với Google',
                            textAlign: TextAlign.center,
                          ),
                        ),
                      ],
                    ),
                  ),
                  OutlinedButton.icon(
                    onPressed: _busy ? null : _phone,
                    icon: const Icon(Icons.phone_outlined),
                    label: Text(
                      _signup
                          ? 'Đăng ký bằng số điện thoại'
                          : 'Tiếp tục bằng số điện thoại',
                    ),
                  ),
                ],
                TextButton.icon(
                  onPressed: _busy
                      ? null
                      : () => Navigator.of(context).push(
                          MaterialPageRoute<void>(
                            builder: (_) => widget.dashboard(null),
                          ),
                        ),
                  icon: const Icon(Icons.play_circle_outline),
                  label: const Text('Xem thử với dữ liệu mẫu'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

InputDecoration input({required String label, IconData? icon}) =>
    InputDecoration(
      labelText: label,
      prefixIcon: icon == null ? null : Icon(icon),
      filled: true,
      fillColor: Colors.white,
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(13)),
    );

class _WorkspaceAccess extends StatefulWidget {
  const _WorkspaceAccess({
    required this.account,
    required this.role,
    required this.dashboard,
  });
  final SignedAccount account;
  final AppRole role;
  final DashboardBuilder dashboard;
  @override
  State<_WorkspaceAccess> createState() => _WorkspaceAccessState();
}

class _WorkspaceAccessState extends State<_WorkspaceAccess> {
  final _name = TextEditingController();
  final _code = TextEditingController();
  final _api = PreviewApi();
  bool _busy = false;
  String? _notice;
  AppRole get _role => widget.role;

  @override
  void dispose() {
    _api.close();
    _name.dispose();
    _code.dispose();
    super.dispose();
  }

  void _enter(Data item) {
    final signed = MobileProfile(widget.account, _role, item);
    Navigator.of(context).pushAndRemoveUntil(
      MaterialPageRoute<void>(builder: (_) => widget.dashboard(signed)),
      (_) => false,
    );
  }

  Future<void> _signOut() async {
    setState(() => _busy = true);
    try {
      await _api.endSession(widget.account.token);
    } catch (_) {}
    if (mounted) Navigator.of(context).pop();
  }

  Future<void> _change({required bool join}) async {
    final value = (join ? _code.text : _name.text).trim();
    if (value.length < (join ? 20 : 2)) {
      setState(
        () =>
            _notice = join ? 'Dán đầy đủ mã được mời.' : 'Nhập tên nhóm trước.',
      );
      return;
    }
    setState(() {
      _busy = true;
      _notice = null;
    });
    try {
      final token = widget.account.token;
      final group = join
          ? await _api.joinSpace(token, value)
          : await _api.createSpace(token, value, _role);
      if (!mounted) return;
      if (group['role'] != _role.apiValue) {
        setState(
          () => _notice =
              'Đã tham gia nhóm. Quay lại và chọn đúng vai trò của mã mời.',
        );
        return;
      }
      _enter(group);
    } catch (error) {
      if (mounted) setState(() => _notice = uiError(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final groups = widget.account.workspaces.where(
      (group) => group['role'] == _role.apiValue,
    );
    final family = _role == AppRole.parent;
    return Scaffold(
      appBar: AppBar(
        title: Text(_role.label),
        actions: [
          IconButton(
            onPressed: _busy ? null : _signOut,
            icon: const Icon(Icons.logout_rounded),
            tooltip: 'Đăng xuất',
          ),
        ],
      ),
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 520),
            child: ListView(
              padding: const EdgeInsets.all(20),
              children: [
                Text(
                  'Xin chào, ${word(widget.account.user['name'])}',
                  style: Theme.of(context).textTheme.headlineSmall,
                ),
                const SizedBox(height: 8),
                Text(
                  _role == AppRole.driver
                      ? 'Dùng mã mời của quản lý để vào đội xe.'
                      : 'Chọn nhóm hiện có hoặc tạo nhóm để ghép camera.',
                ),
                const SizedBox(height: 15),
                for (final group in groups)
                  Card(
                    child: ListTile(
                      title: Text(word(group['name'])),
                      trailing: const Icon(Icons.chevron_right),
                      onTap: _busy ? null : () => _enter(group),
                    ),
                  ),
                if (_role != AppRole.driver) ...[
                  TextField(
                    controller: _name,
                    decoration: input(
                      label: family ? 'Tên gia đình' : 'Tên đội xe',
                    ),
                    textCapitalization: TextCapitalization.sentences,
                  ),
                  const SizedBox(height: 9),
                  FilledButton(
                    onPressed: _busy ? null : () => _change(join: false),
                    child: Text(family ? 'Tạo gia đình' : 'Tạo đội xe'),
                  ),
                  const SizedBox(height: 14),
                ],
                TextField(
                  controller: _code,
                  decoration: input(label: 'Mã mời'),
                  autocorrect: false,
                ),
                const SizedBox(height: 9),
                OutlinedButton(
                  onPressed: _busy ? null : () => _change(join: true),
                  child: const Text('Tham gia bằng mã'),
                ),
                if (_notice != null) ...[
                  const SizedBox(height: 9),
                  Semantics(liveRegion: true, child: Text(_notice!)),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
