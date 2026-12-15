import 'dart:ui' as ui;

import 'package:material_ui/material_ui.dart';

import 'theme.dart';

/// Слабый экран (узкий вьюпорт) — живой блюр отключаем, как data-perf=low в вебе.
bool isLowPerf(BuildContext context) =>
    MediaQuery.of(context).size.width < 600;

/// Фон в духе веба: статичный градиент темы + 4 мягких пятна-волны.
/// Пятна — радиальные градиенты без фильтр-блюра (мягкость зашита в градиент,
/// как «запечённые спрайты» фазы A1 веба). Дрейф — только transform,
/// на слабом железе анимация выключена.
class LiquidBackground extends StatefulWidget {
  const LiquidBackground({super.key, required this.child, this.animate = true});

  final Widget child;
  final bool animate;

  @override
  State<LiquidBackground> createState() => _LiquidBackgroundState();
}

class _LiquidBackgroundState extends State<LiquidBackground>
    with SingleTickerProviderStateMixin {
  late final AnimationController _ctrl = AnimationController(
    vsync: this,
    duration: const Duration(seconds: 32),
  )..repeat(reverse: true);

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  Widget _wave(double size, Alignment pos, Color color, double dx, double dy) {
    return Positioned(
      left: pos.x < 0 ? size * pos.x : null,
      right: pos.x >= 0 ? size * pos.x : null,
      top: pos.y < 0 ? size * pos.y : null,
      bottom: pos.y >= 0 ? size * pos.y : null,
      child: Transform.translate(
        offset: Offset(dx, dy),
        child: Container(
          width: size,
          height: size,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            gradient: RadialGradient(
              colors: [
                color.withValues(alpha: 0.85),
                color.withValues(alpha: 0.35),
                color.withValues(alpha: 0.0),
              ],
              stops: const [0.0, 0.45, 0.75],
            ),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final t = MaxTheme.of(context);
    final size = MediaQuery.of(context).size;
    final vmax = size.longestSide / 100;
    final animate = widget.animate && !isLowPerf(context);

    final stack = Stack(
      fit: StackFit.expand,
      children: [
        Container(
          decoration: BoxDecoration(
            gradient: LinearGradient(
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
              colors: [t.bg0, t.bg1, t.bg0],
              stops: const [0.0, 0.55, 1.0],
            ),
          ),
        ),
        Opacity(
          opacity: t.waveOpacity,
          child: Stack(
            fit: StackFit.expand,
            children: [
              _wave(52 * vmax, const Alignment(-1.15, -1.2), t.waveA,
                  animate ? _ctrl.value * 18 : 0, animate ? _ctrl.value * 12 : 0),
              _wave(58 * vmax, const Alignment(1.2, -0.9), t.waveB,
                  animate ? -_ctrl.value * 14 : 0, animate ? _ctrl.value * 16 : 0),
              if (size.width >= 600) ...[
                _wave(48 * vmax, const Alignment(-0.7, 1.25), t.waveC,
                    animate ? _ctrl.value * 10 : 0, animate ? -_ctrl.value * 10 : 0),
                _wave(34 * vmax, const Alignment(1.1, 1.15), t.waveD,
                    animate ? -_ctrl.value * 8 : 0, animate ? -_ctrl.value * 14 : 0),
              ],
            ],
          ),
        ),
      ],
    );

    return Stack(
      fit: StackFit.expand,
      children: [
        RepaintBoundary(
          child: animate
              ? AnimatedBuilder(animation: _ctrl, builder: (_, _) => stack)
              : stack,
        ),
        widget.child,
      ],
    );
  }
}

/// Стеклянная панель: ClipRRect + BackdropFilter (блюр — бюджетный параметр:
/// на слабом железе автоматически заменяется плоской заливкой градиента).
class GlassPanel extends StatelessWidget {
  const GlassPanel({
    super.key,
    required this.child,
    this.radius = 20,
    this.deep = false,
    this.blurSigma = 12,
    this.padding,
    this.margin,
  });

  final Widget child;
  final double radius;
  final bool deep;
  final double blurSigma;
  final EdgeInsetsGeometry? padding;
  final EdgeInsetsGeometry? margin;

  @override
  Widget build(BuildContext context) {
    final t = MaxTheme.of(context);
    final useBlur = !isLowPerf(context);
    final content = Container(
      padding: padding,
      decoration: BoxDecoration(
        gradient: deep ? t.glassDeepGrad : t.glassGrad,
        borderRadius: BorderRadius.circular(radius),
        border: Border.all(color: t.glassBorder),
        boxShadow: const [
          BoxShadow(color: Color(0x38020812), blurRadius: 24, offset: Offset(0, 10)),
        ],
      ),
      child: child,
    );
    final clipped = ClipRRect(
      borderRadius: BorderRadius.circular(radius),
      child: useBlur
          ? BackdropFilter(
              filter: ui.ImageFilter.blur(sigmaX: blurSigma, sigmaY: blurSigma),
              child: content,
            )
          : content,
    );
    return margin == null ? clipped : Padding(padding: margin!, child: clipped);
  }
}

/// Мелкий стеклянный чип (плоский вариант для списков — без блюра).
class GlassChip extends StatelessWidget {
  const GlassChip({super.key, required this.child, this.padding});

  final Widget child;
  final EdgeInsetsGeometry? padding;

  @override
  Widget build(BuildContext context) {
    final t = MaxTheme.of(context);
    return Container(
      padding: padding ?? const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
      decoration: BoxDecoration(
        color: t.bg1.withValues(alpha: 0.9),
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: t.glassBorder),
      ),
      child: child,
    );
  }
}
