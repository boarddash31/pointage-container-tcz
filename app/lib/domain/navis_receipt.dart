import 'order_iso.dart';
class NavisReceiptException implements Exception {
  const NavisReceiptException(this.message);
  final String message;
  @override String toString()=>message;
}
class NavisReceipt {
  static int? length(String iso) {
    final code = iso.trim().toUpperCase();
    if (!RegExp(r'^[A-Z0-9]{4}$').hasMatch(code)) return null;
    return OrderIso.physicalLengths[code]??switch(code[0]){'2'=>20,'4'=>40,'5'||'L'=>45,_=>null};
  }
  static bool canRegister(String iso)=>RegExp(r'^[24L5][0-9A-Z][GRHPUKT][0-9]$').hasMatch(iso.trim().toUpperCase());
  static String? error(Map<String, dynamic>? reference, {required String operator, required String iso,Set<String>? registeredIsos}) {
    if (reference == null) return null;
    final line = reference['line_operator'] as String? ?? '';
    if (line == 'UNK' || line.isEmpty || reference['operator_known'] != true) {
      return 'Armateur Navis non reconnu ($line). Restitution bloquée : faire corriger le référentiel par le responsable.';
    }
    if (line != operator.trim().toUpperCase()) return 'Armateur incompatible : Navis $line, article ERO $operator. Choisissez un article ERO correspondant.';
    final actual=reference['iso_code'] as String? ?? '';
    if(!(registeredIsos?.contains(actual)??OrderIso.allowed(actual))&&!canRegister(actual))return 'ISO N4 non reconnu ($actual). Vérifiez le code ISO.';
    final expected = iso.isEmpty ? null : length(iso);
    if (expected == null || reference['length_feet'] != expected) {
      return 'Longueur incompatible : Navis ${reference['length_feet']} pieds, article ERO ${expected ?? iso} pieds.';
    }
    if(actual!=iso.trim().toUpperCase())return 'ISO incompatible : N4 $actual, article ERO $iso. Choisissez un article ERO correspondant.';
    return null;
  }
}
