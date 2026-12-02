'use strict';
const data=require('./terminal-zone.json');
function terminalTime(value){
 const epoch=new Date(value).getTime();
 if(!Number.isFinite(epoch)||epoch<data.validFrom||epoch>=data.validUntil)throw new RangeError('Date hors du calendrier du terminal (1970–2100).');
 let low=0,high=data.transitions.length;
 while(low+1<high){const mid=Math.floor((low+high)/2);if(data.transitions[mid][0]<=epoch)low=mid;else high=mid;}
 const iso=new Date(epoch+data.transitions[low][1]*1000).toISOString();return {date:iso.slice(0,10),time:iso.slice(11,19)};
}
module.exports={terminalTime};
