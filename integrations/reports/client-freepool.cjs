'use strict';
const template=require('./freepool-template.json');
const {xlsx}=require('./xlsx.cjs');
const {ReportsError}=require('./calendar.cjs');
const {terminalTime}=require('./terminal-zone.cjs');
function clientFreepool(classified,factors,lineId,window){
 if(!lineId?.trim())throw new ReportsError('dedicated_line_required');
 // Defend the entire attachment even when this renderer is called independently.
 const rows=classified.filter(row=>row.line===lineId).sort((a,b)=>Date.parse(a.time)-Date.parse(b.time)||a.container.localeCompare(b.container));
 const unknown=rows.filter(row=>row.category==='NON CLASSES');
 const sheets=[...template.categories,...(unknown.length?['NON CLASSES']:[])].map(category=>({
  name:category==='OT&FL&HP&CT'?template.specialSheet:category,
  headers:template.headers,widths:template.widths,theme:'client_freepool',
  rows:rows.filter(row=>row.category===category).map(row=>{
   const iso=String(row.iso??'').trim().toUpperCase(),valid=/^[A-Z0-9]{4}$/.test(iso);
   const timestamp=terminalTime(row.time);
   return [row.container,lineId,iso,row.type_code??(valid?template.typeCodes[iso[2]]??'':''),row.size||(valid?template.lengthCodes[iso[0]]??'':''),
    valid?template.heightCodes[iso[1]]??'':'',timestamp.date,timestamp.time];
  }),
 }));
 const columns=unknown.length?13:12,matrix=Array.from({length:7},()=>Array(columns).fill(''));
 const pending=rows.filter(row=>row.evp===null).length,day=terminalTime(Date.parse(window.to)-1).date;
 matrix[0][0]=template.title;
 matrix[1][0]='Client / armateur';matrix[1][1]=lineId;matrix[1][4]='Date';matrix[1][7]=day.split('-').reverse().join('/');
 template.categories.forEach((category,index)=>{const c=template.recapColumns[index];matrix[2][c]=template.recapLabels[index];matrix[3][c]=rows.filter(row=>row.category===category).length;});
 matrix[2][10]='Recap';matrix[3][10]=rows.length;
 matrix[2][11]=pending?'EVP connus':'EVP';matrix[3][11]=rows.reduce((sum,row)=>sum+(row.evp??0),0);
 if(unknown.length){matrix[2][12]='NON CLASSES';matrix[3][12]=unknown.length;}
 if(pending)matrix[4][0]=`${pending} conteneur(s) : ISO ou facteur EVP à vérifier ; total EVP incomplet.`;
 matrix[5][0]='Facteurs EVP utilisés : '+[20,40,45].map(size=>`${size} pieds : ${factors.get(size)??'Non paramétré'}`).join('; ')+'. HT : notation pieds.pouces (8.6 = 8 pieds 6 pouces).';
 const endTime=terminalTime(window.to);
 matrix[6][0]=`Fin du shift / période : ${endTime.date} ${endTime.time} (Maroc). Stock juste avant cette fin.`;
 const end=unknown.length?'M':'L';
 sheets.push({name:'RECAP',rows:matrix,widths:Array.from({length:columns},(_,i)=>i===0?20:i===11?17:14),
  theme:'client_freepool',headerRows:[2],titleRows:[0],totalRows:[3],bordered:false,autoFilter:false,freezeRows:0,
  rowHeights:{0:28,2:34,3:24,4:28,5:28,6:24},
  merges:[...template.recapMerges.map(ref=>ref.replace(/L(1|6|7)$/g,end+'$1')),`A5:${end}5`],
 });
 return xlsx(sheets);
}
module.exports={clientFreepool};
