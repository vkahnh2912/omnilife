import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:omnilife_mobile/main.dart';

void main() {
  final loginScroll = find
      .byWidgetPredicate(
        (widget) =>
            widget is Scrollable && widget.axisDirection == AxisDirection.down,
      )
      .first;

  testWidgets('Mã đăng nhập lần đầu mở bước đặt mật khẩu cho tài xế', (
    tester,
  ) async {
    await tester.pumpWidget(const OmniLifeApp());
    await tester.enterText(
      find.byType(TextFormField).at(0),
      'driver@example.test',
    );
    await tester.enterText(
      find.byType(TextFormField).at(1),
      'omfa_12345678901234567890123456789012',
    );
    final login = find.widgetWithText(FilledButton, 'Đăng nhập');
    await tester.ensureVisible(login);
    await tester.tap(login);
    await tester.pumpAndSettle();
    expect(find.text('Mã kích hoạt tài xế'), findsOneWidget);
    expect(find.text('Mật khẩu mới'), findsOneWidget);
  });

  testWidgets('Đăng nhập có đủ ba vai trò và đường vào bản mẫu', (
    tester,
  ) async {
    await tester.pumpWidget(const OmniLifeApp());
    expect(find.text('Quản lý đội xe'), findsOneWidget);
    expect(find.text('Bố mẹ'), findsOneWidget);
    expect(find.text('Tài xế'), findsOneWidget);
    expect(find.text('Email hoặc tên đăng nhập'), findsOneWidget);
    expect(find.text('Mật khẩu'), findsOneWidget);
    await tester.tap(find.text('Bố mẹ'));
    await tester.pump();
    final chip = tester.widget<ChoiceChip>(
      find.widgetWithText(ChoiceChip, 'Bố mẹ'),
    );
    expect(chip.selected, isTrue);
    await tester.scrollUntilVisible(
      find.text('Xem thử với dữ liệu mẫu'),
      240,
      scrollable: loginScroll,
    );
    expect(find.text('Xem thử với dữ liệu mẫu'), findsOneWidget);
  });

  testWidgets('Đăng nhập mở được số điện thoại và khôi phục mật khẩu', (
    tester,
  ) async {
    await tester.pumpWidget(const OmniLifeApp());
    final google = find.text('Đăng nhập với Google');
    await tester.scrollUntilVisible(google, 180, scrollable: loginScroll);
    expect(google, findsOneWidget);

    final phone = find.text('Tiếp tục bằng số điện thoại');
    await tester.scrollUntilVisible(phone, 180, scrollable: loginScroll);
    await tester.ensureVisible(phone);
    await tester.tap(phone);
    await tester.pumpAndSettle();
    expect(find.text('Số điện thoại'), findsOneWidget);
    expect(find.text('Gửi mã OTP'), findsOneWidget);
    await tester.pageBack();
    await tester.pumpAndSettle();

    final recovery = find.text('Quên mật khẩu?');
    await tester.scrollUntilVisible(recovery, -180, scrollable: loginScroll);
    await tester.ensureVisible(recovery);
    await tester.tap(recovery);
    await tester.pumpAndSettle();
    expect(find.text('Quên mật khẩu'), findsOneWidget);
    expect(find.text('Gửi mã qua email'), findsOneWidget);
  });
}
