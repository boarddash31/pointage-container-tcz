class GateRole {
  static bool isGate(String role)=>role=='gate'||role=='entree'||role=='sortie';
  static String canonical(String role)=>isGate(role)?'gate':role;
  static List<String> display(Iterable<String> roles)=>roles.map(canonical).toSet().toList();
  static String label(String role)=>canonical(role)=='gate'?'Agent Gate · Entrée et Sortie':role.toUpperCase();
}
