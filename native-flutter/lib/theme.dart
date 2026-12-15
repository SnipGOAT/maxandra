import 'package:material_ui/material_ui.dart';

/// Токены темы MAXandra — перенесены 1:1 из src/index.css (5 тем).
/// Градиент акцента, цвета волн и стеклянных поверхностей берутся отсюда,
/// а не из Material ColorScheme: визуал пилота должен совпадать с вебом.
class MaxTheme extends ThemeExtension<MaxTheme> {
  const MaxTheme({
    required this.id,
    required this.bg0,
    required this.bg1,
    required this.bg2,
    required this.tx,
    required this.txDim,
    required this.txFaint,
    required this.acc,
    required this.acc2,
    required this.accInk,
    required this.waveA,
    required this.waveB,
    required this.waveC,
    required this.waveD,
    required this.waveOpacity,
    required this.glassBorder,
    required this.glassBgTop,
    required this.glassBgBottom,
    required this.glassDeepTop,
    required this.glassDeepBottom,
  });

  final String id;
  final Color bg0;
  final Color bg1;
  final Color bg2;
  final Color tx;
  final Color txDim;
  final Color txFaint;
  final Color acc;
  final Color acc2;
  final Color accInk;
  final Color waveA;
  final Color waveB;
  final Color waveC;
  final Color waveD;
  final double waveOpacity;
  final Color glassBorder;
  final Color glassBgTop;
  final Color glassBgBottom;
  final Color glassDeepTop;
  final Color glassDeepBottom;

  LinearGradient get accGrad => LinearGradient(
        begin: Alignment.topLeft,
        end: Alignment.bottomRight,
        colors: [acc, acc2],
      );

  LinearGradient get glassGrad => LinearGradient(
        begin: Alignment.topLeft,
        end: Alignment.bottomRight,
        colors: [glassBgTop, glassBgBottom],
      );

  LinearGradient get glassDeepGrad => LinearGradient(
        begin: Alignment.topLeft,
        end: Alignment.bottomRight,
        colors: [glassDeepTop, glassDeepBottom],
      );

  static const midnight = MaxTheme(
    id: 'midnight',
    bg0: Color(0xFF040A13),
    bg1: Color(0xFF0A1626),
    bg2: Color(0xFF10233C),
    tx: Color(0xFFEAF6FF),
    txDim: Color(0xFF93AAC4),
    txFaint: Color(0xFF798DA4),
    acc: Color(0xFF45E0C0),
    acc2: Color(0xFF38B6E8),
    accInk: Color(0xFF04241C),
    waveA: Color(0xFF1FD9B0),
    waveB: Color(0xFF2E9FE8),
    waveC: Color(0xFFB8508F),
    waveD: Color(0xFFD9A13C),
    waveOpacity: 0.55,
    glassBorder: Color(0x29BEE3FF),
    glassBgTop: Color(0x1CFFFFFF),
    glassBgBottom: Color(0x09FFFFFF),
    glassDeepTop: Color(0xB8102238),
    glassDeepBottom: Color(0x9908171E),
  );

  static const light = MaxTheme(
    id: 'light',
    bg0: Color(0xFFD9ECF5),
    bg1: Color(0xFFE6F3F8),
    bg2: Color(0xFFF2FAFD),
    tx: Color(0xFF0C2136),
    txDim: Color(0xFF486581),
    txFaint: Color(0xFF526A80),
    acc: Color(0xFF088166),
    acc2: Color(0xFF0D79B0),
    accInk: Color(0xFFEAFFF7),
    waveA: Color(0xFF37D3AE),
    waveB: Color(0xFF4AA8E0),
    waveC: Color(0xFFE27BA4),
    waveD: Color(0xFFE8B45E),
    waveOpacity: 0.5,
    glassBorder: Color(0xBFFFFFFF),
    glassBgTop: Color(0xA8FFFFFF),
    glassBgBottom: Color(0x4DFFFFFF),
    glassDeepTop: Color(0xD1FFFFFF),
    glassDeepBottom: Color(0xA8E9F3FC),
  );

  static const emerald = MaxTheme(
    id: 'emerald',
    bg0: Color(0xFF03110C),
    bg1: Color(0xFF07231A),
    bg2: Color(0xFF0C3325),
    tx: Color(0xFFE6FFF4),
    txDim: Color(0xFF8FBFA8),
    txFaint: Color(0xFF779D8B),
    acc: Color(0xFF34E39B),
    acc2: Color(0xFF2EC9C0),
    accInk: Color(0xFF03211A),
    waveA: Color(0xFF17C97D),
    waveB: Color(0xFF14B8A6),
    waveC: Color(0xFF0E9F6E),
    waveD: Color(0xFF84CC16),
    waveOpacity: 0.55,
    glassBorder: Color(0x2996FFD2),
    glassBgTop: Color(0x1CFFFFFF),
    glassBgBottom: Color(0x09FFFFFF),
    glassDeepTop: Color(0xB8102238),
    glassDeepBottom: Color(0x9908171E),
  );

  static const sunset = MaxTheme(
    id: 'sunset',
    bg0: Color(0xFF150A08),
    bg1: Color(0xFF261210),
    bg2: Color(0xFF3A1C14),
    tx: Color(0xFFFFECE4),
    txDim: Color(0xFFC9A08F),
    txFaint: Color(0xFFA68577),
    acc: Color(0xFFFF8A5C),
    acc2: Color(0xFFFF5C8A),
    accInk: Color(0xFF2B0D06),
    waveA: Color(0xFFFF7A45),
    waveB: Color(0xFFE84393),
    waveC: Color(0xFFFDCB6E),
    waveD: Color(0xFFFF6B6B),
    waveOpacity: 0.55,
    glassBorder: Color(0x2BFFC8AA),
    glassBgTop: Color(0x1CFFFFFF),
    glassBgBottom: Color(0x09FFFFFF),
    glassDeepTop: Color(0xB8102238),
    glassDeepBottom: Color(0x9908171E),
  );

  static const amethyst = MaxTheme(
    id: 'amethyst',
    bg0: Color(0xFF0D0716),
    bg1: Color(0xFF1A0F2E),
    bg2: Color(0xFF291A45),
    tx: Color(0xFFF0E9FF),
    txDim: Color(0xFFA99CC9),
    txFaint: Color(0xFF9186AA),
    acc: Color(0xFFB07AFF),
    acc2: Color(0xFF7A5CFF),
    accInk: Color(0xFF0A0413),
    waveA: Color(0xFF9B5CF6),
    waveB: Color(0xFF7C3AED),
    waveC: Color(0xFFD946EF),
    waveD: Color(0xFF6366F1),
    waveOpacity: 0.55,
    glassBorder: Color(0x2BD2BCFF),
    glassBgTop: Color(0x1CFFFFFF),
    glassBgBottom: Color(0x09FFFFFF),
    glassDeepTop: Color(0xB8102238),
    glassDeepBottom: Color(0x9908171E),
  );

  static const all = [midnight, light, emerald, sunset, amethyst];

  static MaxTheme of(BuildContext context) =>
      Theme.of(context).extension<MaxTheme>() ?? midnight;

  @override
  ThemeExtension<MaxTheme> copyWith({
    Color? bg0,
    Color? bg1,
    Color? bg2,
    Color? tx,
    Color? txDim,
    Color? txFaint,
    Color? acc,
    Color? acc2,
    Color? accInk,
    Color? waveA,
    Color? waveB,
    Color? waveC,
    Color? waveD,
    double? waveOpacity,
    Color? glassBorder,
    Color? glassBgTop,
    Color? glassBgBottom,
    Color? glassDeepTop,
    Color? glassDeepBottom,
  }) =>
      MaxTheme(
        id: id,
        bg0: bg0 ?? this.bg0,
        bg1: bg1 ?? this.bg1,
        bg2: bg2 ?? this.bg2,
        tx: tx ?? this.tx,
        txDim: txDim ?? this.txDim,
        txFaint: txFaint ?? this.txFaint,
        acc: acc ?? this.acc,
        acc2: acc2 ?? this.acc2,
        accInk: accInk ?? this.accInk,
        waveA: waveA ?? this.waveA,
        waveB: waveB ?? this.waveB,
        waveC: waveC ?? this.waveC,
        waveD: waveD ?? this.waveD,
        waveOpacity: waveOpacity ?? this.waveOpacity,
        glassBorder: glassBorder ?? this.glassBorder,
        glassBgTop: glassBgTop ?? this.glassBgTop,
        glassBgBottom: glassBgBottom ?? this.glassBgBottom,
        glassDeepTop: glassDeepTop ?? this.glassDeepTop,
        glassDeepBottom: glassDeepBottom ?? this.glassDeepBottom,
      );

  @override
  ThemeExtension<MaxTheme> lerp(ThemeExtension<MaxTheme>? other, double t) {
    if (other is! MaxTheme) return this;
    Color c(Color a, Color b) => Color.lerp(a, b, t)!;
    return MaxTheme(
      id: t < 0.5 ? id : other.id,
      bg0: c(bg0, other.bg0),
      bg1: c(bg1, other.bg1),
      bg2: c(bg2, other.bg2),
      tx: c(tx, other.tx),
      txDim: c(txDim, other.txDim),
      txFaint: c(txFaint, other.txFaint),
      acc: c(acc, other.acc),
      acc2: c(acc2, other.acc2),
      accInk: c(accInk, other.accInk),
      waveA: c(waveA, other.waveA),
      waveB: c(waveB, other.waveB),
      waveC: c(waveC, other.waveC),
      waveD: c(waveD, other.waveD),
      waveOpacity: waveOpacity + (other.waveOpacity - waveOpacity) * t,
      glassBorder: c(glassBorder, other.glassBorder),
      glassBgTop: c(glassBgTop, other.glassBgTop),
      glassBgBottom: c(glassBgBottom, other.glassBgBottom),
      glassDeepTop: c(glassDeepTop, other.glassDeepTop),
      glassDeepBottom: c(glassDeepBottom, other.glassDeepBottom),
    );
  }
}

/// MaterialThemeData на основе токенов MAXandra (пилот: midnight по умолчанию).
ThemeData maxThemeData(MaxTheme t) {
  final brightness =
      t.id == 'light' ? Brightness.light : Brightness.dark;
  return ThemeData(
    brightness: brightness,
    useMaterial3: true,
    scaffoldBackgroundColor: t.bg0,
    colorScheme: ColorScheme(
      brightness: brightness,
      primary: t.acc,
      onPrimary: t.accInk,
      secondary: t.acc2,
      onSecondary: t.accInk,
      surface: t.bg1,
      onSurface: t.tx,
      error: const Color(0xFFFF5C7A),
      onError: Colors.white,
    ),
    extensions: [t],
    fontFamily: 'Roboto',
  );
}
