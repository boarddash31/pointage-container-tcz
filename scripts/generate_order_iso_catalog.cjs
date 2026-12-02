'use strict';
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),catalog=require('../integrations/reference/order-iso.json');
if(new Set(catalog.codes).size!==catalog.codes.length||catalog.codes.some(c=>!(/^[A-Z0-9]{4}$/).test(c)))throw Error('Invalid ISO catalogue');
if(catalog.equipment.length!==catalog.codes.length||catalog.equipment.some((e,i)=>e.code!==catalog.codes[i]||![20,40,45].includes(e.length_feet)||![20,40].includes(e.report_size_feet)))throw Error('Invalid equipment mappings');
const codes=catalog.codes.map(c=>`'${c}'`).join(',');
fs.writeFileSync(path.join(root,'app/lib/domain/order_iso.dart'),`// Generated from integrations/reference/order-iso.json.\nclass OrderIso {\n static const codes=<String>[${codes}];\n static const physicalLengths=<String,int>{${catalog.equipment.map(e=>`'${e.code}':${e.length_feet}`).join(',')}};\n static const reportSizes=<String,int>{${catalog.equipment.map(e=>`'${e.code}':${e.report_size_feet}`).join(',')}};\n static bool allowed(String iso)=>codes.contains(iso.trim().toUpperCase());\n}\n`);
fs.writeFileSync(path.join(root,'backend/Pointage.Api/OrderIso.cs'),`// Generated from integrations/reference/order-iso.json.\nnamespace Pointage.Api;\npublic static class OrderIso {\n public static readonly System.Collections.Generic.HashSet<string> Codes=new(System.StringComparer.Ordinal){${catalog.codes.map(c=>`"${c}"`).join(',')}};\n public static bool Allowed(string iso)=>Codes.Contains(iso.Trim().ToUpperInvariant());\n}\n`);
console.log(catalog.version,catalog.codes.length);
