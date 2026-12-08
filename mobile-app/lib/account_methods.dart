import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:google_sign_in/google_sign_in.dart';

import 'access.dart' show input;
import 'preview_api.dart';

class GoogleAccess {
  static Future<void>? _init;
  static String? _client;
  static bool get initialized => _init != null;

  static Future<Data?> authenticate(
    PreviewApi api,
    AppRole role, {
    bool link = false,
    bool register = false,
  }) async {
    final config = await api.authCall('GET', '/auth/config');
    final client = config['googleClientId'];
    if (client is! String || client.isEmpty) {
      throw StateError('Đăng nhập Google cần cấu hình OAuth trên máy chủ.');
    }
    if (_client != null && _client != client) {
      throw StateError('Cấu hình Google đã đổi. Hãy mở lại OmniLife.');
    }
    _client = client;
    final provider = GoogleSignIn.instance;
    _init ??= provider.initialize(serverClientId: client);
    try {
      await _init!;
    } catch (_) {
      _init = null;
      _client = null;
      throw StateError(
        'Không khởi tạo được Google. Kiểm tra OAuth và ký ứng dụng.',
      );
    }
    try {
      final identity = await provider.authenticate();
      final token = identity.authentication.idToken;
      if (token == null) {
        throw StateError('Google chưa cấp thông tin xác thực.');
      }
      return await api.authCall(
        'POST',
        '/auth/google',
        signed: link,
        payload: {
          'idToken': token,
          'role': role.apiValue,
          if (link) 'link': true,
          if (register) 'register': true,
        },
      );
    } on GoogleSignInException catch (error) {
      if (error.code == GoogleSignInExceptionCode.canceled) return null;
      throw StateError(
        'Google chưa xác thực được tài khoản. Hãy kiểm tra cấu hình hoặc thử lại.',
      );
    }
  }

  static Future<void> signOut() async {
    if (initialized) await GoogleSignIn.instance.signOut();
  }
}

class PhoneAccessPage extends StatefulWidget {
  const PhoneAccessPage({
    super.key,
    required this.role,
    this.profile,
    this.register = false,
  });
  final AppRole role;
  final MobileProfile? profile;
  final bool register;

  @override
  State<PhoneAccessPage> createState() => _PhoneAccessState();
}

class _PhoneAccessState extends State<PhoneAccessPage> {
  late final _api = PreviewApi(profile: widget.profile);
  final _phone = TextEditingController();
  final _code = TextEditingController();
  final _name = TextEditingController();
  String? _challenge;
  String? _notice;
  bool _busy = false;
  bool get _link => widget.profile != null;

  @override
  void dispose() {
    _api.close();
    _phone.dispose();
    _code.dispose();
    _name.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    if (_busy) return;
    if (_phone.text.trim().length < 9) {
      setState(() => _notice = 'Nhập số điện thoại, ví dụ 0912345678.');
      return;
    }
    await _working(() async {
      final result = await _api.authCall(
        'POST',
        '/auth/phone/start',
        signed: _link,
        payload: {'phone': _phone.text.trim(), if (_link) 'link': true},
      );
      if (mounted) {
        setState(() {
          _challenge = word(result['challengeId'], '');
          _code.clear();
        });
      }
    });
  }

  Future<void> _verify() async {
    if (_busy || _challenge == null) return;
    if (!RegExp(r'^\d{4,10}$').hasMatch(_code.text.trim())) {
      setState(() => _notice = 'Nhập mã xác thực trong tin nhắn SMS.');
      return;
    }
    await _working(() async {
      final result = await _api.authCall(
        'POST',
        '/auth/phone/verify',
        signed: _link,
        payload: {
          'challengeId': _challenge,
          'code': _code.text.trim(),
          'role': widget.role.apiValue,
          if (_name.text.trim().isNotEmpty) 'name': _name.text.trim(),
          if (_link) 'link': true,
          if (widget.register) 'register': true,
        },
      );
      if (mounted) Navigator.of(context).pop(result);
    });
  }

  Future<void> _working(Future<void> Function() run) async {
    FocusScope.of(context).unfocus();
    setState(() {
      _busy = true;
      _notice = null;
    });
    try {
      await run();
    } catch (error) {
      if (mounted) setState(() => _notice = uiError(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: Text(
        _link
            ? 'Liên kết số điện thoại'
            : widget.register
            ? 'Đăng ký bằng số điện thoại'
            : 'Tiếp tục bằng số điện thoại',
      ),
    ),
    body: SafeArea(
      child: _FormArea(
        children: [
          const Text(
            'OmniLife gửi mã xác thực qua SMS tới số điện thoại bạn nhập.',
          ),
          if (widget.role == AppRole.driver && !_link) ...[
            const SizedBox(height: 8),
            const Text(
              'Tài xế mới dùng mã quản lý cấp để kích hoạt, rồi liên kết số điện thoại trong mục Tài khoản.',
            ),
          ],
          const SizedBox(height: 15),
          TextField(
            controller: _phone,
            keyboardType: TextInputType.phone,
            autofillHints: const [AutofillHints.telephoneNumber],
            readOnly: _challenge != null || _busy,
            decoration: input(
              label: 'Số điện thoại',
              icon: Icons.phone_outlined,
            ),
          ),
          if (_challenge != null) ...[
            const SizedBox(height: 11),
            TextField(
              controller: _code,
              keyboardType: TextInputType.number,
              autofillHints: const [AutofillHints.oneTimeCode],
              inputFormatters: [
                FilteringTextInputFormatter.digitsOnly,
                LengthLimitingTextInputFormatter(10),
              ],
              decoration: input(label: 'Mã OTP'),
              onSubmitted: (_) => unawaited(_verify()),
            ),
            if (widget.register) ...[
              const SizedBox(height: 11),
              TextField(
                controller: _name,
                maxLength: 80,
                decoration: input(label: 'Họ tên nếu tạo tài khoản mới'),
              ),
            ],
          ],
          if (_notice != null) _noticeText(context, _notice!),
          const SizedBox(height: 13),
          FilledButton(
            onPressed: _busy
                ? null
                : _challenge == null
                ? _send
                : _verify,
            child: Text(
              _busy
                  ? 'Đang xử lý…'
                  : _challenge == null
                  ? 'Gửi mã OTP'
                  : 'Xác thực OTP',
            ),
          ),
          if (_challenge != null)
            Wrap(
              spacing: 7,
              children: [
                TextButton(
                  onPressed: _busy ? null : _send,
                  child: const Text('Gửi lại mã'),
                ),
                TextButton(
                  onPressed: _busy
                      ? null
                      : () => setState(() {
                          _challenge = null;
                          _notice = null;
                          _code.clear();
                        }),
                  child: const Text('Đổi số điện thoại'),
                ),
              ],
            ),
        ],
      ),
    ),
  );
}

class PasswordRecoveryPage extends StatefulWidget {
  const PasswordRecoveryPage({super.key, required this.email});
  final String email;
  @override
  State<PasswordRecoveryPage> createState() => _PasswordRecoveryState();
}

class _PasswordRecoveryState extends State<PasswordRecoveryPage> {
  final _api = PreviewApi();
  late final _email = TextEditingController(text: widget.email);
  final _code = TextEditingController();
  final _password = TextEditingController();
  final _confirm = TextEditingController();
  bool _requested = false;
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _api.close();
    _email.dispose();
    _code.dispose();
    _password.dispose();
    _confirm.dispose();
    super.dispose();
  }

  Future<void> _submit({bool resend = false}) async {
    if (_busy) return;
    final email = _email.text.trim();
    final reset = _requested && !resend;
    if (!email.contains('@')) {
      setState(() => _error = 'Nhập email tài khoản OmniLife.');
      return;
    }
    if (reset &&
        (_code.text.length != 8 ||
            _password.text.length < 10 ||
            _password.text.length > 128 ||
            _password.text != _confirm.text)) {
      setState(
        () => _error =
            'Nhập mã 8 số và xác nhận mật khẩu mới từ 10 đến 128 ký tự.',
      );
      return;
    }
    FocusScope.of(context).unfocus();
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      if (reset) {
        await _api.authCall(
          'POST',
          '/auth/password/reset',
          payload: {
            'email': email,
            'code': _code.text,
            'password': _password.text,
          },
        );
        await StoredLogin.clear();
        if (mounted) Navigator.of(context).pop(true);
      } else {
        await _api.authCall(
          'POST',
          '/auth/password/start',
          payload: {'email': email},
        );
        if (mounted) {
          setState(() {
            _requested = true;
            _code.clear();
          });
        }
      }
    } catch (error) {
      if (mounted) setState(() => _error = uiError(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Quên mật khẩu')),
    body: SafeArea(
      child: _FormArea(
        children: [
          Text(
            _requested
                ? 'Nếu email thuộc một tài khoản OmniLife, bạn sẽ nhận được mã 8 số có hiệu lực trong 12 phút.'
                : 'Nhập email tài khoản để nhận mã đặt lại mật khẩu. Tài khoản số điện thoại có thể tiếp tục bằng OTP SMS.',
          ),
          const SizedBox(height: 15),
          TextField(
            controller: _email,
            keyboardType: TextInputType.emailAddress,
            readOnly: _requested || _busy,
            decoration: input(label: 'Email tài khoản'),
            autofillHints: const [AutofillHints.email],
          ),
          if (_requested) ...[
            const SizedBox(height: 10),
            TextField(
              controller: _code,
              keyboardType: TextInputType.number,
              inputFormatters: [
                FilteringTextInputFormatter.digitsOnly,
                LengthLimitingTextInputFormatter(8),
              ],
              decoration: input(label: 'Mã từ email'),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: _password,
              obscureText: true,
              decoration: input(label: 'Mật khẩu mới'),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: _confirm,
              obscureText: true,
              decoration: input(label: 'Nhập lại mật khẩu mới'),
            ),
          ],
          if (_error != null) _noticeText(context, _error!),
          const SizedBox(height: 14),
          FilledButton(
            onPressed: _busy ? null : _submit,
            child: Text(
              _busy
                  ? 'Đang xử lý…'
                  : _requested
                  ? 'Đặt mật khẩu mới'
                  : 'Gửi mã qua email',
            ),
          ),
          if (_requested)
            Wrap(
              spacing: 8,
              children: [
                TextButton(
                  onPressed: _busy ? null : () => _submit(resend: true),
                  child: const Text('Gửi lại mã'),
                ),
                TextButton(
                  onPressed: _busy
                      ? null
                      : () => setState(() {
                          _requested = false;
                          _error = null;
                          _code.clear();
                        }),
                  child: const Text('Đổi email'),
                ),
              ],
            ),
        ],
      ),
    ),
  );
}

class AccountMethodsPage extends StatefulWidget {
  const AccountMethodsPage({super.key, required this.profile});
  final MobileProfile profile;
  @override
  State<AccountMethodsPage> createState() => _AccountMethodsState();
}

class _AccountMethodsState extends State<AccountMethodsPage> {
  late final _api = PreviewApi(profile: widget.profile);
  late Data _user = widget.profile.account.user;
  bool _busy = false;
  String? _notice;

  @override
  void dispose() {
    _api.close();
    super.dispose();
  }

  Future<void> _link({required bool phone}) async {
    setState(() {
      _busy = true;
      _notice = null;
    });
    try {
      final result = phone
          ? await Navigator.of(context).push<Data>(
              MaterialPageRoute<Data>(
                builder: (_) => PhoneAccessPage(
                  role: widget.profile.role,
                  profile: widget.profile,
                ),
              ),
            )
          : await GoogleAccess.authenticate(
              _api,
              widget.profile.role,
              link: true,
            );
      if (result?['linked'] == true) {
        final info = await _api.whoAmI(widget.profile.account.token);
        if (mounted) {
          setState(() {
            _user = info.user;
            _notice = 'Đã liên kết phương thức đăng nhập.';
          });
        }
      }
    } catch (error) {
      if (mounted) setState(() => _notice = uiError(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Tài khoản')),
    body: SafeArea(
      child: _FormArea(
        children: [
          Text(
            word(_user['name']),
            style: Theme.of(context).textTheme.headlineSmall,
          ),
          const SizedBox(height: 6),
          Text(widget.profile.role.label),
          const SizedBox(height: 14),
          ListTile(
            title: const Text('Email'),
            subtitle: Text(word(_user['email'], 'Chưa có email')),
          ),
          ListTile(
            title: const Text('Số điện thoại'),
            subtitle: Text(word(_user['phone'], 'Chưa liên kết')),
          ),
          ListTile(
            title: const Text('Google'),
            subtitle: Text(
              _user['googleLinked'] == true ? 'Đã liên kết' : 'Chưa liên kết',
            ),
          ),
          const SizedBox(height: 12),
          if (_user['phone'] == null)
            OutlinedButton.icon(
              onPressed: _busy ? null : () => _link(phone: true),
              icon: const Icon(Icons.phone_outlined),
              label: const Text('Liên kết số điện thoại'),
            ),
          if (_user['googleLinked'] != true)
            OutlinedButton.icon(
              onPressed: _busy ? null : () => _link(phone: false),
              icon: const Icon(Icons.link),
              label: const Text('Liên kết Google'),
            ),
          if (_notice != null) _noticeText(context, _notice!),
        ],
      ),
    ),
  );
}

Widget _noticeText(BuildContext context, String text) => Padding(
  padding: const EdgeInsets.only(top: 12),
  child: Semantics(
    liveRegion: true,
    child: Text(
      text,
      style: TextStyle(color: Theme.of(context).colorScheme.primary),
    ),
  ),
);

class _FormArea extends StatelessWidget {
  const _FormArea({required this.children});
  final List<Widget> children;
  @override
  Widget build(BuildContext context) => Center(
    child: ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: 520),
      child: ListView(
        padding: const EdgeInsets.fromLTRB(22, 14, 22, 30),
        children: children,
      ),
    ),
  );
}
