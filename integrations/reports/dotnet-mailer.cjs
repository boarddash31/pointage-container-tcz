'use strict';
const {ReportsError}=require('./calendar.cjs');
function createDotnetMailer({url=process.env.POINTAGE_SQL_API_URL??'http://127.0.0.1:19091/',key=process.env.POINTAGE_INTEGRATION_KEY,fetcher=fetch}={}){
 const base=new URL(url);
 if(base.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(base.hostname)||base.pathname!=='/'||base.username||base.password||base.search||base.hash)throw new ReportsError('invalid_mail_backend',503);
 const available=typeof key==='string'&&/^[A-Za-z0-9_-]{43,256}$/.test(key);
 return {available,transport:'dotnet',
  async verify(){throw new ReportsError('smtp_test_required');},
  async send(config,{recipients,name,id,scheduledAt,window,attachment}){
   if(!available){const error=new ReportsError('smtp_driver_unavailable',503);error.deliveryUncertain=false;throw error;}
   if(!Buffer.isBuffer(attachment)||attachment.length>20*1024*1024){const error=new ReportsError('report_attachment_too_large');error.deliveryUncertain=false;throw error;}
   try{
    const response=await fetcher(new URL('internal/mail/send',base),{method:'POST',headers:{'Content-Type':'application/json','X-Pointage-Integration-Key':key},
     redirect:'error',signal:AbortSignal.timeout(60000),body:JSON.stringify({config:{host:config.host,port:config.port,from:config.from,security:config.security,username:config.username??'',password:config.password??''},
      recipients,name,id,scheduled_at:scheduledAt,window_from:window.from,window_to:window.to,attachment_base64:attachment.toString('base64')})});
    const text=await response.text();if(text.length>65536)throw Error('Unexpected mail result');
    let result;try{result=JSON.parse(text);}catch{throw Error('Invalid mail result');}
    if(!response.ok){const allowed=['invalid_smtp','smtp_implicit_tls_unsupported','smtp_auth_requires_tls','smtp_password_required','invalid_recipients','invalid_mail','admin_required','access_denied','smtp_busy','smtp_send_failed','smtp_delivery_unknown'];
     const error=new ReportsError(allowed.includes(result.error)?result.error:'smtp_send_failed',response.status);
     error.deliveryUncertain=result.delivery_uncertain!==false;throw error;
    }
    if(!Number.isInteger(result.accepted)||!Number.isInteger(result.rejected)||result.accepted<0||result.rejected<0||result.accepted+result.rejected!==recipients.length)throw Error('Ambiguous mail result');
    if(result.accepted===0){const error=new ReportsError('smtp_recipients_rejected',422);error.deliveryUncertain=false;throw error;}
    return {accepted:result.accepted,rejected:result.rejected};
   }catch(error){if(error instanceof ReportsError)throw error;const failure=new ReportsError('smtp_delivery_unknown',503);failure.deliveryUncertain=true;throw failure;}
  },
 };
}
module.exports={createDotnetMailer};
