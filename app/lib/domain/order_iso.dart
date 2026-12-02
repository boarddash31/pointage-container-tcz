// Generated from integrations/reference/order-iso.json.
class OrderIso {
 static const codes=<String>['45G1','22G1','55G1','45R1','L5G1','22R1','22P3','45P3','42P3','22U1','45U1','42U1','22K2'];
 static const physicalLengths=<String,int>{'45G1':40,'22G1':20,'55G1':45,'45R1':40,'L5G1':45,'22R1':20,'22P3':20,'45P3':40,'42P3':40,'22U1':20,'45U1':40,'42U1':40,'22K2':20};
 static const reportSizes=<String,int>{'45G1':40,'22G1':20,'55G1':40,'45R1':40,'L5G1':40,'22R1':20,'22P3':20,'45P3':40,'42P3':40,'22U1':20,'45U1':40,'42U1':40,'22K2':20};
 static bool allowed(String iso)=>codes.contains(iso.trim().toUpperCase());
}
