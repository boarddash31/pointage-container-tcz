'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
async function generate(){
 const source=JSON.parse(await fs.readFile(path.resolve(__dirname,'../integrations/reports/freepool-template.json'),'utf8'));
 const literal=value=>JSON.stringify(value).replaceAll('$','\\$');
 const fields=['title','categories','specialSheet','unknownSheet','headers','widths','recapColumns','recapLabels','recapMerges','heightCodes','lengthCodes','typeCodes','fallbackEvp'];
 const dart='// Generated from integrations/reports/freepool-template.json.\n// Edit the shared template, then run scripts/generate_freepool_template.cjs.\nclass FreepoolTemplate {\n'+fields.map(key=>'  static const '+key+' = '+literal(source[key])+';').join('\n')+'\n}\n';
 await fs.writeFile(path.resolve(__dirname,'../app/lib/data/freepool_template.g.dart'),dart);
}
module.exports={generate};
if(require.main===module)generate().catch(error=>{console.error(error);process.exitCode=1;});
