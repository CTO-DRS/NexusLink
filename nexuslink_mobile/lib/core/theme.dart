import 'package:flutter/material.dart';

/// نظام تصميم NexusLink المطابق لنسخة الويب حرفيًا.
/// الألوان محوَّلة من متغيرات oklch في src/app/globals.css
/// (scripts/oklch-to-hex.mjs) — لا تغيير بديهي.
class NexusColors {
  NexusColors._();

  // ---- Light (من :root في globals.css) ----
  static const Color lightBackground = Color(0xFFF6F7FA);
  static const Color lightForeground = Color(0xFF12161F);
  static const Color lightCard = Color(0xFFFFFFFF);
  static const Color lightPrimary = Color(0xFF4163E4);
  static const Color lightPrimaryFg = Color(0xFFFCFCFC);
  static const Color lightSecondary = Color(0xFFECEEF5);
  static const Color lightSecondaryFg = Color(0xFF262D42);
  static const Color lightMuted = Color(0xFFEEF0F4);
  static const Color lightMutedFg = Color(0xFF5F636F);
  static const Color lightAccent = Color(0xFFE2EBFF);
  static const Color lightAccentFg = Color(0xFF203378);
  static const Color lightDestructive = Color(0xFFDB2B33);
  static const Color lightBorder = Color(0xFFDFE1E7);
  static const Color lightInput = Color(0xFFDBDEE5);
  static const Color lightRing = Color(0xFF4163E4);

  // ---- Dark (من .dark في globals.css) ----
  static const Color darkBackground = Color(0xFF0A0C13);
  static const Color darkForeground = Color(0xFFEDEEF3);
  static const Color darkCard = Color(0xFF141720);
  static const Color darkPopover = Color(0xFF181B25);
  static const Color darkPrimary = Color(0xFF7197FF);
  static const Color darkPrimaryFg = Color(0xFF080B14);
  static const Color darkSecondary = Color(0xFF20242E);
  static const Color darkSecondaryFg = Color(0xFFEDEEF3);
  static const Color darkMuted = Color(0xFF20242E);
  static const Color darkMutedFg = Color(0xFF9B9EA8);
  static const Color darkAccent = Color(0xFF212A44);
  static const Color darkAccentFg = Color(0xFFEDEEF3);
  static const Color darkDestructive = Color(0xFFF05653);
  static const Color darkBorder = Color(0x17FFFFFF); // 9% white
  static const Color darkInput = Color(0x21FFFFFF); // 13% white
  static const Color darkRing = Color(0xFF7197FF);

  // ---- ألوان الحالة الدلالية (هوية 2027 — المرحلة 2) ----
  static const Color lightSuccess = Color(0xFF0FA05C);
  static const Color lightWarning = Color(0xFFDC7D00);
  static const Color lightInfo = Color(0xFF0093C5);
  static const Color darkSuccess = Color(0xFF43C07A);
  static const Color darkWarning = Color(0xFFF2AF48);
  static const Color darkInfo = Color(0xFF43B2E1);
}

/// نصف القطر الموحد: --radius: 1rem → 16px (هوية 2027).
const double kRadius = 16;

class NexusTheme {
  NexusTheme._();

  /// P0/G3: الخط مضمَّن محليًا (assets/fonts — رخصة OFL) — صفر جلب من الشبكة وقت التشغيل.
  static const String kFontFamily = 'IBMPlexSansArabic';

  static TextTheme _textTheme(ColorScheme cs) =>
      ThemeData(brightness: cs.brightness).textTheme.apply(fontFamily: kFontFamily);

  static ThemeData light() {
    const cs = ColorScheme.light(
      primary: NexusColors.lightPrimary,
      onPrimary: NexusColors.lightPrimaryFg,
      secondary: NexusColors.lightSecondary,
      onSecondary: NexusColors.lightSecondaryFg,
      surface: NexusColors.lightCard,
      onSurface: NexusColors.lightForeground,
      error: NexusColors.lightDestructive,
      outline: NexusColors.lightBorder,
    );
    final base = ThemeData(
      useMaterial3: true,
      brightness: Brightness.light,
      colorScheme: cs,
      scaffoldBackgroundColor: NexusColors.lightBackground,
    );
    return base.copyWith(
      textTheme: _textTheme(cs),
      appBarTheme: const AppBarTheme(
        backgroundColor: NexusColors.lightBackground,
        foregroundColor: NexusColors.lightForeground,
        elevation: 0,
        centerTitle: false,
        titleTextStyle: TextStyle(
          fontFamily: kFontFamily,
          fontSize: 18, fontWeight: FontWeight.w700, color: NexusColors.lightForeground,
        ),
      ),
      cardTheme: CardTheme(
        color: NexusColors.lightCard,
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(kRadius),
          side: const BorderSide(color: NexusColors.lightBorder),
        ),
        margin: EdgeInsets.zero,
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: NexusColors.lightCard,
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(kRadius),
          borderSide: const BorderSide(color: NexusColors.lightInput),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(kRadius),
          borderSide: const BorderSide(color: NexusColors.lightInput),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(kRadius),
          borderSide: const BorderSide(color: NexusColors.lightRing, width: 2),
        ),
        contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          backgroundColor: NexusColors.lightPrimary,
          foregroundColor: NexusColors.lightPrimaryFg,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(kRadius)),
          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
          textStyle: const TextStyle(fontFamily: kFontFamily, fontWeight: FontWeight.w700, fontSize: 14),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: NexusColors.lightSecondaryFg,
          side: const BorderSide(color: NexusColors.lightBorder),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(kRadius)),
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
        ),
      ),
      chipTheme: base.chipTheme.copyWith(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
      ),
      dividerTheme: const DividerThemeData(color: NexusColors.lightBorder, thickness: 1),
      snackBarTheme: SnackBarThemeData(
        backgroundColor: NexusColors.lightForeground,
        contentTextStyle: const TextStyle(fontFamily: kFontFamily, color: NexusColors.lightBackground),
        behavior: SnackBarBehavior.floating,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
      ),
      bottomNavigationBarTheme: const BottomNavigationBarThemeData(
        backgroundColor: NexusColors.lightCard,
        selectedItemColor: NexusColors.lightPrimary,
        unselectedItemColor: NexusColors.lightMutedFg,
        type: BottomNavigationBarType.fixed,
        elevation: 0,
      ),
    );
  }

  static ThemeData dark() {
    const cs = ColorScheme.dark(
      primary: NexusColors.darkPrimary,
      onPrimary: NexusColors.darkPrimaryFg,
      secondary: NexusColors.darkSecondary,
      onSecondary: NexusColors.darkSecondaryFg,
      surface: NexusColors.darkCard,
      onSurface: NexusColors.darkForeground,
      error: NexusColors.darkDestructive,
      outline: NexusColors.darkBorder,
    );
    final base = ThemeData(
      useMaterial3: true,
      brightness: Brightness.dark,
      colorScheme: cs,
      scaffoldBackgroundColor: NexusColors.darkBackground,
    );
    return base.copyWith(
      textTheme: _textTheme(cs),
      appBarTheme: const AppBarTheme(
        backgroundColor: NexusColors.darkBackground,
        foregroundColor: NexusColors.darkForeground,
        elevation: 0,
        centerTitle: false,
        titleTextStyle: TextStyle(
          fontFamily: kFontFamily,
          fontSize: 18, fontWeight: FontWeight.w700, color: NexusColors.darkForeground,
        ),
      ),
      cardTheme: CardTheme(
        color: NexusColors.darkCard,
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(kRadius),
          side: const BorderSide(color: NexusColors.darkBorder),
        ),
        margin: EdgeInsets.zero,
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: NexusColors.darkPopover,
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(kRadius),
          borderSide: const BorderSide(color: NexusColors.darkBorder),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(kRadius),
          borderSide: const BorderSide(color: NexusColors.darkBorder),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(kRadius),
          borderSide: const BorderSide(color: NexusColors.darkRing, width: 2),
        ),
        contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          backgroundColor: NexusColors.darkPrimary,
          foregroundColor: NexusColors.darkPrimaryFg,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(kRadius)),
          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
          textStyle: const TextStyle(fontFamily: kFontFamily, fontWeight: FontWeight.w700, fontSize: 14),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: NexusColors.darkSecondaryFg,
          side: const BorderSide(color: NexusColors.darkBorder),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(kRadius)),
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
        ),
      ),
      chipTheme: base.chipTheme.copyWith(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
      ),
      dividerTheme: const DividerThemeData(color: NexusColors.darkBorder, thickness: 1),
      snackBarTheme: SnackBarThemeData(
        backgroundColor: NexusColors.darkPopover,
        contentTextStyle: const TextStyle(fontFamily: kFontFamily, color: NexusColors.darkForeground),
        behavior: SnackBarBehavior.floating,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
      ),
      bottomNavigationBarTheme: const BottomNavigationBarThemeData(
        backgroundColor: NexusColors.darkCard,
        selectedItemColor: NexusColors.darkPrimary,
        unselectedItemColor: NexusColors.darkMutedFg,
        type: BottomNavigationBarType.fixed,
        elevation: 0,
      ),
    );
  }
}
