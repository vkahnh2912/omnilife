import 'dart:math' as math;

import 'package:flutter/material.dart';

import 'preview_api.dart';

class FleetMap extends StatelessWidget {
  const FleetMap({super.key, required this.vehicles, required this.onVehicle});
  final List<Data> vehicles;
  final ValueChanged<Data> onVehicle;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: const Color(0xff142b28),
      borderRadius: BorderRadius.circular(22),
      clipBehavior: Clip.antiAlias,
      child: SizedBox(
        height: 254,
        child: LayoutBuilder(
          builder: (context, area) {
            return Stack(
              fit: StackFit.expand,
              children: [
                const CustomPaint(painter: _MapDrawing()),
                const Positioned(
                  left: 14,
                  top: 14,
                  child: _MapLabel(
                    icon: Icons.layers_outlined,
                    label: 'Sơ đồ minh họa',
                  ),
                ),
                for (final vehicle in vehicles)
                  if (asData(vehicle['lastPosition']) case final position
                      when position.isNotEmpty)
                    _marker(area, vehicle, position),
                const Positioned(
                  left: 15,
                  bottom: 13,
                  child: Text(
                    'TP. HỒ CHÍ MINH',
                    style: TextStyle(
                      color: Color(0xffd2e0d7),
                      fontSize: 10,
                      fontWeight: FontWeight.w700,
                      letterSpacing: 1.6,
                    ),
                  ),
                ),
              ],
            );
          },
        ),
      ),
    );
  }

  Widget _marker(BoxConstraints area, Data vehicle, Data position) {
    final x = ((decimal(position['lon']) - 106.690) / 0.028).clamp(0.13, 0.86);
    final y = ((10.788 - decimal(position['lat'])) / 0.024).clamp(0.24, 0.77);
    final trip = asData(vehicle['trip']);
    final isAlert = vehicle['alert'] != null;
    final stop = asData(trip['stop']);
    final color = isAlert
        ? const Color(0xffffac94)
        : stop['status'] == 'resting'
        ? const Color(0xfff2d99c)
        : const Color(0xffb4e0bb);
    final plate = word(vehicle['plate']);
    return AnimatedPositioned(
      key: ValueKey(vehicle['id']),
      duration: const Duration(milliseconds: 450),
      curve: Curves.easeOutCubic,
      left: x * area.maxWidth - 26,
      top: y * area.maxHeight - 25,
      child: Semantics(
        button: true,
        label: 'Xem xe $plate',
        child: Material(
          color: Colors.transparent,
          shape: const CircleBorder(),
          child: InkWell(
            onTap: () => onVehicle(vehicle),
            customBorder: const CircleBorder(),
            child: SizedBox.square(
              dimension: 52,
              child: Center(
                child: Container(
                  width: 37,
                  height: 37,
                  decoration: BoxDecoration(
                    color: color,
                    shape: BoxShape.circle,
                    border: Border.all(
                      color: const Color(0xff142b28),
                      width: 2,
                    ),
                    boxShadow: const [
                      BoxShadow(
                        color: Color(0x38000000),
                        blurRadius: 6,
                        offset: Offset(0, 2),
                      ),
                    ],
                  ),
                  child: Icon(
                    isAlert
                        ? Icons.priority_high_rounded
                        : Icons.local_shipping_outlined,
                    size: 19,
                    color: const Color(0xff142b28),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _MapLabel extends StatelessWidget {
  const _MapLabel({required this.icon, required this.label});
  final IconData icon;
  final String label;
  @override
  Widget build(BuildContext context) => DecoratedBox(
    decoration: BoxDecoration(
      color: const Color(0xff10231f),
      borderRadius: BorderRadius.circular(8),
    ),
    child: Padding(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 5),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, color: const Color(0xffd9e6df), size: 14),
          const SizedBox(width: 5),
          Text(
            label,
            style: const TextStyle(color: Color(0xffe1ece6), fontSize: 11),
          ),
        ],
      ),
    ),
  );
}

class _MapDrawing extends CustomPainter {
  const _MapDrawing();

  @override
  void paint(Canvas canvas, Size size) {
    final w = size.width;
    final h = size.height;
    Offset point(double x, double y) => Offset(x * w, y * h);
    final background = Paint()..color = const Color(0xff142b28);
    canvas.drawRect(Offset.zero & size, background);
    final minor = Paint()
      ..color = const Color(0xff304740)
      ..strokeWidth = 1
      ..style = PaintingStyle.stroke;
    for (var i = -1; i <= 11; i++) {
      final n = i / 10;
      final bend = (i % 3) * .018;
      final path = Path()
        ..moveTo(n * w, 0)
        ..quadraticBezierTo((n + .10 + bend) * w, .53 * h, (n - .037) * w, h);
      canvas.drawPath(path, minor);
    }
    for (var i = 0; i < 11; i++) {
      final n = i / 10;
      final path = Path()
        ..moveTo(0, (n + .04) * h)
        ..cubicTo(
          .25 * w,
          (n - .12) * h,
          .68 * w,
          (n + .12) * h,
          w,
          (n - .03) * h,
        );
      canvas.drawPath(path, minor);
    }
    final parks = Paint()..color = const Color(0xff233e35);
    canvas.drawRRect(
      RRect.fromRectAndRadius(
        Rect.fromPoints(point(.07, .45), point(.20, .57)),
        const Radius.circular(5),
      ),
      parks,
    );
    canvas.drawRRect(
      RRect.fromRectAndRadius(
        Rect.fromPoints(point(.79, .14), point(.91, .30)),
        const Radius.circular(5),
      ),
      parks,
    );
    final water = Path()
      ..moveTo(w * .64, -6)
      ..cubicTo(w * .91, h * .19, w * .36, h * .47, w * .49, h * .66)
      ..cubicTo(w * .57, h * .81, w * .84, h * .76, w * .78, h + 12);
    canvas.drawPath(
      water,
      Paint()
        ..color = const Color(0xff366070)
        ..strokeWidth = 34
        ..style = PaintingStyle.stroke,
    );
    canvas.drawPath(
      water,
      Paint()
        ..color = const Color(0xff254d60)
        ..strokeWidth = 31
        ..style = PaintingStyle.stroke,
    );
    final roads = Paint()
      ..color = const Color(0xff53675d)
      ..strokeWidth = 2
      ..style = PaintingStyle.stroke;
    final roadA = Path()
      ..moveTo(-10, h * .68)
      ..quadraticBezierTo(w * .32, h * .22, w + 8, h * .43);
    final roadB = Path()
      ..moveTo(w * .27, -8)
      ..cubicTo(w * .30, h * .42, w * .16, h * .48, w * .39, h * .68)
      ..lineTo(w * .50, h + 8);
    canvas.drawPath(roadA, roads);
    canvas.drawPath(roadB, roads);
    canvas.drawLine(point(.40, .59), point(.76, .54), roads);
    label(canvas, 'QUẬN 1', point(.20, .29));
    label(canvas, 'THỦ THIÊM', point(.69, .34));
    canvas.save();
    final riverText = point(.51, .70);
    canvas.translate(riverText.dx, riverText.dy);
    canvas.rotate(-math.pi / 7);
    label(canvas, 'SÔNG SÀI GÒN', Offset.zero, water: true);
    canvas.restore();
  }

  void label(Canvas canvas, String text, Offset at, {bool water = false}) {
    final painter = TextPainter(
      text: TextSpan(
        text: text,
        style: TextStyle(
          color: water ? const Color(0xffb8d6df) : const Color(0xff9fb6a6),
          fontSize: 8,
          letterSpacing: .8,
          fontWeight: FontWeight.w600,
        ),
      ),
      textDirection: TextDirection.ltr,
    )..layout();
    painter.paint(canvas, at);
  }

  @override
  bool shouldRepaint(covariant _MapDrawing oldDelegate) => false;
}
