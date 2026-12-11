// Generated from integrations/reports/freepool-template.json.
// Edit the shared template, then run scripts/generate_freepool_template.cjs.
class FreepoolTemplate {
  static const title = "STOCK DES CONTENEURS VIDES";
  static const categories = ["20 DV","40 DV ST","40 DV HC","45 DV","FRIGO 20","FRIGO 40","OT&FL&HP&CT"];
  static const specialSheet = "OT&FL&HP&CT20_40_45&PW20_40_45";
  static const unknownSheet = "AUTRES CONTENEURS";
  static const headers = ["CONTENEUR","LIGNE","ISO","TP","LG","HT","DATE D ARRIVEE AU TERMINAL","HEURE D ARRIVEE AU TERMINAL"];
  static const widths = [22,14,10,8,8,8,30,32];
  static const recapColumns = [0,1,2,3,5,7,8];
  static const recapLabels = ["20 DV","40 DV ST","40 DV HC","45 DV","FRIGO 20","FRIGO 40","OT & FL & HP & CT"];
  static const recapMerges = ["A1:L1","E2:F2","H2:J2","D3:E3","D4:E4","F3:G3","F4:G4","I3:J3","I4:J4","A6:L6","A7:L7"];
  static const heightCodes = {"0":"8.0","2":"8.6","5":"9.6"};
  static const lengthCodes = {"2":20,"4":40,"5":45,"L":45};
  static const typeCodes = {"G":"DV","R":"RE","H":"RE","U":"OT","P":"CF","T":"CT","K":"TK"};
  static const fallbackEvp = {"20":1,"40":2,"45":2};
}
