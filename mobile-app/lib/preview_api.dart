import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/foundation.dart' show kReleaseMode;
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

typedef Data = Map<String, dynamic>;

Data asData(Object? value) => value is Data ? value : {};
List<Data> asList(Object? value) =>
    value is List ? value.whereType<Data>().toList() : [];
String word(Object? value, [String fallback = '—']) =>
    value is String && value.isNotEmpty ? value : fallback;
double decimal(Object? value) => value is num ? value.toDouble() : 0;

enum AppRole {
  manager('manager', 'Quản lý đội xe', 'fleet'),
  parent('parent', 'Bố mẹ', 'family'),
  driver('driver', 'Tài xế', 'fleet');

  const AppRole(this.apiValue, this.label, this.kind);
  final String apiValue;
  final String label;
  final String kind;
}

class ApiFailure extends StateError {
  ApiFailure(this.status, String message) : super(message);
  final int status;
}

class StoredLogin {
  static const _store = FlutterSecureStorage();
  static const _key = 'omnilife.session.v1';
  static Future<(String, AppRole)?> read() async {
    try {
      final raw = await _store.read(key: _key);
      if (raw == null) return null;
      final value = asData(jsonDecode(raw));
      final role = AppRole.values
          .where((role) => role.apiValue == value['role'])
          .firstOrNull;
      final token = word(value['token'], '');
      return token.startsWith('omu_') && role != null ? (token, role) : null;
    } catch (_) {
      return null;
    }
  }

  static Future<void> save(String token, AppRole role) async {
    try {
      await _store.write(
        key: _key,
        value: jsonEncode({'token': token, 'role': role.apiValue}),
      );
    } catch (_) {}
  }

  static Future<void> clear() async {
    try {
      await _store.delete(key: _key);
    } catch (_) {}
  }
}

class SignedAccount {
  SignedAccount(Data result)
    : token = word(result['token'], ''),
      user = asData(result['user']),
      workspaces = asList(result['workspaces']),
      assignedVehicleId = asData(result['assignedVehicle'])['id'] as String?;
  final String token;
  final Data user;
  final List<Data> workspaces;
  final String? assignedVehicleId;
}

class MobileProfile {
  const MobileProfile(this.account, this.role, this.workspace);
  final SignedAccount account;
  final AppRole role;
  final Data workspace;
  String get path => '/workspaces/${word(workspace['id'])}';
}

class PreviewApi {
  PreviewApi({this.profile});
  static const _demo = String.fromEnvironment(
    'PREVIEW_API',
    defaultValue: kReleaseMode ? '' : 'http://10.0.2.2:8788/v1',
  );
  static const liveBase = String.fromEnvironment(
    'OMNILIFE_API',
    defaultValue: kReleaseMode
        ? 'https://omnilife.demoweb360.top/v1'
        : 'http://10.0.2.2:8787/v1',
  );
  final MobileProfile? profile;
  final _client = HttpClient()..connectionTimeout = const Duration(seconds: 4);
  final _accounts = <String, SignedAccount>{};
  String get _workspace => profile!.path;

  Future<HttpClientResponse> _open(
    String method,
    String path, {
    String? token,
    Data? payload,
    bool demo = false,
  }) async {
    final origin = demo ? _demo : liveBase;
    final base = Uri.tryParse(origin);
    if (kReleaseMode &&
        (base == null ||
            base.scheme != 'https' ||
            base.host.isEmpty ||
            base.userInfo.isNotEmpty ||
            base.hasQuery ||
            base.hasFragment)) {
      throw StateError(
        demo
            ? 'Bản này chưa được cấp máy chủ dữ liệu mẫu.'
            : 'Bản này chưa được cấu hình máy chủ HTTPS của OmniLife.',
      );
    }
    final request = await _client.openUrl(
      method,
      Uri.parse('${origin.replaceFirst(RegExp(r"/+$"), '')}$path'),
    );
    if (token != null) {
      request.headers.set(HttpHeaders.authorizationHeader, 'Bearer $token');
    }
    if (payload != null) {
      request.headers.contentType = ContentType.json;
      request.write(jsonEncode(payload));
    }
    return request.close().timeout(const Duration(seconds: 8));
  }

  Future<Data> _request(
    String method,
    String path, {
    String? token,
    Data? payload,
    bool demo = false,
  }) async {
    final response = await _open(
      method,
      path,
      token: token,
      payload: payload,
      demo: demo,
    );
    final result = asData(
      jsonDecode(
        await utf8.decoder
            .bind(response)
            .join()
            .timeout(const Duration(seconds: 8)),
      ),
    );
    if (response.statusCode >= 400) {
      if (response.statusCode == 401 && demo) {
        _accounts.removeWhere((_, value) => value.token == token);
      }
      throw ApiFailure(
        response.statusCode,
        word(
          asData(result['error'])['message'] ?? result['message'],
          path == '/system-admin/login' && response.statusCode == 404
              ? 'Máy chủ này chưa bật quản trị trên ứng dụng.'
              : 'Yêu cầu chưa thực hiện được.',
        ),
      );
    }
    return result;
  }

  Future<Data> authCall(
    String method,
    String path, {
    Data? payload,
    bool signed = false,
  }) => _request(
    method,
    path,
    payload: payload,
    token: signed ? profile!.account.token : null,
  );

  Future<Data> systemAdmin(
    String method,
    String path, {
    String? token,
    Data? payload,
  }) => _request(method, '/system-admin/$path', token: token, payload: payload);

  Future<SignedAccount> whoAmI(String token) async => SignedAccount({
    ...await _request('GET', '/me', token: token),
    'token': token,
  });

  Future<Data> action(String method, String path, {Data? payload}) => _request(
    method,
    '$_workspace$path',
    token: profile!.account.token,
    payload: payload,
  );

  Future<SignedAccount> signIn(String email, String password) async =>
      SignedAccount(
        await _request(
          'POST',
          '/auth/login',
          payload: {'email': email, 'password': password},
        ),
      );

  Future<SignedAccount> signUp(
    String name,
    String email,
    String password,
    AppRole role,
  ) async => SignedAccount(
    await _request(
      'POST',
      '/auth/register',
      payload: {
        'name': name,
        'email': email,
        'password': password,
        'mode': role == AppRole.parent ? 'family' : 'driver',
        'role': role.apiValue,
      },
    ),
  );

  Future<Data> createSpace(String token, String name, AppRole role) => _request(
    'POST',
    '/workspaces',
    token: token,
    payload: {'kind': role.kind, 'name': name},
  );

  Future<Data> joinSpace(String token, String code) => _request(
    'POST',
    '/invitations/accept',
    token: token,
    payload: {'code': code},
  );

  Future<void> signOut() async {
    if (profile case final signed?) {
      await endSession(signed.account.token);
    }
  }

  Future<void> endSession(String token) async {
    try {
      await _request('POST', '/auth/logout', token: token);
    } finally {
      await StoredLogin.clear();
    }
  }

  Future<Data> _surface(
    String method,
    String endpoint,
    String demoAccount, {
    Data? payload,
  }) async {
    if (profile != null) return action(method, endpoint, payload: payload);
    final account = _accounts[demoAccount] ??= SignedAccount(
      await _request(
        'POST',
        '/auth/login',
        demo: true,
        payload: {
          'email': '$demoAccount@demo.invalid',
          'password': 'omnilife-local-preview-only',
        },
      ),
    );
    if (account.workspaces.isEmpty) {
      throw StateError('Bản xem thử đang khởi tạo.');
    }
    final workspace = word(account.workspaces.first['id']);
    return _request(
      method,
      '/workspaces/$workspace$endpoint',
      token: account.token,
      demo: true,
      payload: payload,
    );
  }

  Future<Data> fleet() => _surface('GET', '/map', 'admin');

  Future<Data> home() => _surface('GET', '/events', 'family');

  Future<Data> driver() async {
    final results = await Future.wait([
      _surface('GET', '/trips', 'driver'),
      if (profile != null) action('GET', '/vehicles'),
    ]);
    final trips = asList(results.first['trips']);
    final active =
        trips.where((trip) => trip['endedAt'] == null).firstOrNull ?? {};
    final vehicles = results.length == 2
        ? asList(results[1]['vehicles'])
        : <Data>[];
    final vehicle =
        vehicles.where((car) => car['id'] == active['vehicleId']).firstOrNull ??
        {};
    return {...active, 'vehicles': vehicles, 'displayPlate': vehicle['plate']};
  }

  Future<void> requestStop(String trip) async =>
      _surface('POST', '/trips/$trip/stop', 'admin', payload: {'minutes': 20});

  Future<void> decide(String event, bool approved) async => _surface(
    'POST',
    '/events/$event/decision',
    'family',
    payload: {'approved': approved},
  );

  Future<void> driverAction(String trip, String stop, String action) async =>
      _surface('POST', '/trips/$trip/stop/$stop/$action', 'driver');

  Future<Data> accountAction(String method, String path, {Data? payload}) =>
      _request(method, path, token: profile!.account.token, payload: payload);
  Future<SignedAccount> activateDriver(
    String email,
    String code,
    String password,
  ) async => SignedAccount(
    await _request(
      'POST',
      '/auth/activate-driver',
      payload: {'email': email, 'code': code, 'password': password},
    ),
  );
  Future<Uint8List?> cameraFrame(String deviceId, {bool live = false}) =>
      _bytes('$_workspace/devices/$deviceId/${live ? 'live' : 'frame'}');
  Future<Uint8List> eventPhoto(String path) async {
    if (!path.startsWith('/v1/workspaces/')) {
      throw StateError('Đường dẫn ảnh chưa hợp lệ.');
    }
    return (await _bytes(path.substring(3)))!;
  }

  Future<Uint8List?> _bytes(String path) async {
    final response = await _open('GET', path, token: profile!.account.token);
    if (response.statusCode == 204) {
      await response.drain<void>();
      return null;
    }
    if (response.statusCode != 200) {
      await response.drain<void>();
      throw StateError('Chưa xem được ảnh.');
    }
    final bytes = await response.fold(
      BytesBuilder(copy: false),
      (buffer, chunk) => buffer..add(chunk),
    );
    return bytes.takeBytes();
  }

  Future<Uint8List> frame(String deviceId) async {
    final response = await _open(
      'GET',
      '$_workspace/devices/$deviceId/frame',
      token: profile!.account.token,
    );
    final bytes = await response.fold(
      BytesBuilder(copy: false),
      (buffer, chunk) => buffer..add(chunk),
    );
    if (response.statusCode != 200) {
      throw StateError('Ảnh kiểm tra chưa có hoặc đã hết hạn.');
    }
    return bytes.takeBytes();
  }

  void close() => _client.close(force: true);
}

String uiError(Object error) => error is StateError
    ? error.message
    : 'Chưa kết nối được với backend OmniLife.';
