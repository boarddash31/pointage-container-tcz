// Generated from integrations/reference/order-iso.json.
namespace Pointage.Api;
public static class OrderIso {
 public static readonly System.Collections.Generic.HashSet<string> Codes=new(System.StringComparer.Ordinal){"45G1","22G1","55G1","45R1","L5G1","22R1","22P3","45P3","42P3","22U1","45U1","42U1","22K2"};
 public static bool Allowed(string iso)=>Codes.Contains(iso.Trim().ToUpperInvariant());
}
