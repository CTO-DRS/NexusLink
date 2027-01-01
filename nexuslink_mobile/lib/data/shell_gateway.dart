import 'package:flutter/services.dart';

/// عقد القشرة §61 — البوابة الوحيدة بين واجهة Flutter والطبقة الأصلية.
/// اليوم القشرة Flutter وقناتاها؛ غدًا أي قشرة تنفذ الاسمين نفسيهما
/// (أو تُستبدل البوابة) بلا لمس خدمة واحدة. أسماء الأساليب والأحداث
/// عقد مع MainActivity.kt كما هي حرفيًا.
class ShellGateway {
  static const MethodChannel method = MethodChannel('nexuslink/agent');
  static const EventChannel events = EventChannel('nexuslink/agent/events');
}
