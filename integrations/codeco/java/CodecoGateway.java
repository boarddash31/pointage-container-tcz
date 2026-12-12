import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import java.util.Hashtable;
import java.util.Map;
import javax.jms.Connection;
import javax.jms.ConnectionFactory;
import javax.jms.DeliveryMode;
import javax.jms.Message;
import javax.jms.MessageConsumer;
import javax.jms.MessageProducer;
import javax.jms.Session;
import javax.jms.TextMessage;
import javax.jms.Topic;
import javax.naming.Context;
import javax.naming.InitialContext;

/** JMS 1.1 bridge. Vendor JARs must be provided by webMethods IT, never downloaded from an unofficial source. */
public final class CodecoGateway {
    static String safeCode(String value){return value!=null&&value.matches("[A-Za-z0-9_.:/+\\-]{1,100}")?value:"invalid";}
    static void trace(String event,String id,String details){System.out.println(event+" time="+Instant.now()+" trace="+id+" "+details);}
    private static String required(String key){String value=System.getenv(key);if(value==null||value.isBlank())throw new IllegalArgumentException("missing_configuration");return value;}
    private static String optional(String key,String fallback){String value=System.getenv(key);return value==null||value.isBlank()?fallback:value;}
    private static final String REQUEST_TOPIC="logistic/outgoingMessagesRequest/xmlOutgoingMessagesRequestTopic";
    private static final String RESPONSE_TOPIC="logistic/containerDepartureConfirmationMessage/xmlContainerDepartureConfirmationMessageTopic";
    public static void main(String[] args) {
        Connection connection=null; Session session=null; InitialContext naming=null; int exitCode=0;String phase="CONFIGURATION";
        try{
            URI endpoint=URI.create(required("CODECO_API_URL"));
            boolean loopback="http".equals(endpoint.getScheme())&&SetHelper.local(endpoint.getHost());
            if((!loopback&&!"https".equals(endpoint.getScheme()))||endpoint.getUserInfo()!=null||endpoint.getRawQuery()!=null||endpoint.getRawFragment()!=null)
                throw new IllegalArgumentException("invalid_api_url");
            String token=required("CODECO_API_TOKEN");if(token.length()<32)throw new IllegalArgumentException("invalid_api_token");
            Hashtable<String,String> env=new Hashtable<>();
            env.put(Context.INITIAL_CONTEXT_FACTORY,"com.pcbsys.nirvana.nSpace.NirvanaContextFactory");
            env.put(Context.PROVIDER_URL,required("JMS_PROVIDER_URL"));
            String user=System.getenv("JMS_USERNAME"),password=System.getenv("JMS_PASSWORD");
            if((user==null)!=(password==null))throw new IllegalArgumentException("incomplete_jms_credentials");
            if(user!=null){env.put(Context.SECURITY_PRINCIPAL,user);env.put(Context.SECURITY_CREDENTIALS,password);}
            phase="JNDI_CONTEXT";naming=new InitialContext(env);
            phase="CONNECTION_FACTORY_LOOKUP";
            ConnectionFactory factory=(ConnectionFactory)naming.lookup(required("JMS_CONNECTION_FACTORY"));
            phase="JMS_AUTHENTICATION";
            connection=user==null?factory.createConnection():factory.createConnection(user,password);
            phase="JMS_CLIENT_ID";
            connection.setClientID(required("JMS_CLIENT_ID"));
            phase="TRANSACTED_SESSION";
            session=connection.createSession(true,Session.SESSION_TRANSACTED);
            if(!session.getTransacted())throw new IllegalStateException("transaction_not_supported");
            phase="TOPIC_LOOKUP";
            Topic input=(Topic)naming.lookup(optional("JMS_REQUEST_TOPIC_JNDI",REQUEST_TOPIC)),output=(Topic)naming.lookup(optional("JMS_RESPONSE_TOPIC_JNDI",RESPONSE_TOPIC));
            phase="DURABLE_SUBSCRIPTION";
            MessageConsumer consumer=session.createDurableSubscriber(input,required("JMS_SUBSCRIPTION_NAME"));
            phase="RESPONSE_PRODUCER";
            MessageProducer producer=session.createProducer(output); producer.setDeliveryMode(DeliveryMode.PERSISTENT);
            HttpClient http=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(15)).followRedirects(HttpClient.Redirect.NEVER).build();
            connection.start();
            System.out.println("CODECO gateway ready; durable subscription active.");
            System.out.println("CODECO tracing enabled: zps-codeco-trace-20261211-v1 (UTC timestamps).");
            System.out.println("CODECO XML compatibility: zps-codeco-xml-20261211-v2 (schema/documentType optional).");
            while(!Thread.currentThread().isInterrupted()){
                phase="RECEIVE";
                Message incoming=consumer.receive(1000);if(incoming==null)continue;
                String traceId=UUID.randomUUID().toString();
                try{
                    trace("CODECO_REQUEST_RECEIVED",traceId,"message_type="+(incoming instanceof TextMessage?"TextMessage":"unsupported"));
                    phase="REQUEST_XML";
                    if(!(incoming instanceof TextMessage))throw new IllegalArgumentException("request_is_not_text");
                    Map<String,String> criteria=RequestParser.request(((TextMessage)incoming).getText());
                    trace("CODECO_REQUEST_ROUTING",traceId,"clientId="+safeCode(criteria.get("clientId"))+" terminalId="+safeCode(criteria.get("terminalId"))+" messageType="+safeCode(criteria.get("messageType")));
                    String body=RequestParser.json(criteria);
                    HttpRequest request=HttpRequest.newBuilder(endpoint).timeout(Duration.ofSeconds(90))
                        .header("Authorization","Bearer "+token).header("Content-Type","application/json").header("X-Codeco-Trace-Id",traceId)
                        .POST(HttpRequest.BodyPublishers.ofString(body,StandardCharsets.UTF_8)).build();
                    phase="CODECO_HTTP";HttpResponse<InputStream> reply=http.send(request,HttpResponse.BodyHandlers.ofInputStream());
                    String xml;
                    try(InputStream stream=reply.body()){
                        byte[] bytes=stream.readNBytes(16000001);if(bytes.length>16000000)throw new IllegalArgumentException("response_limit");
                        xml=new String(bytes,StandardCharsets.UTF_8);
                    }
                    trace("CODECO_API_RESPONSE",traceId,"status="+reply.statusCode()+" movements="+safeCode(reply.headers().firstValue("X-Codeco-Movement-Count").orElse("unknown"))+" error="+safeCode(reply.headers().firstValue("X-Codeco-Error-Code").orElse("none")));
                    if(reply.statusCode()==204){phase="JMS_COMMIT_IGNORED";session.commit();trace("CODECO_REQUEST_IGNORED",traceId,"reason="+safeCode(reply.headers().firstValue("X-Codeco-Ignore-Reason").orElse("outside_scope")));continue;}
                    if(reply.statusCode()!=200){System.err.println("CODECO API HTTP status: "+reply.statusCode());throw new IllegalStateException("api_rejected_request");}
                    phase="RESPONSE_XML";
                    RequestParser.validateResponse(xml,criteria);
                    phase="JMS_PUBLICATION";
                    TextMessage response=session.createTextMessage(xml);
                    String correlation=incoming.getJMSCorrelationID();
                    response.setJMSCorrelationID(correlation==null?incoming.getJMSMessageID():correlation);
                    producer.send(response);
                    phase="JMS_COMMIT";session.commit(); // Receive acknowledgement and reply publication share ONE broker transaction.
                    trace("CODECO_RESPONSE_COMMITTED",traceId,"published=true");
                    System.out.println("CODECO response committed to broker; downstream MSC delivery is tracked by webMethods.");
                }catch(Exception failed){
                    trace("CODECO_REQUEST_FAILED",traceId,"phase="+phase+" type="+safeCode(failed.getClass().getSimpleName()));
                    try{session.rollback();}catch(Exception ignored){}
                    // Stop instead of acknowledging/loss or an endless poison-message loop. IT recovery/DLQ policy owns retries.
                    throw new IllegalStateException("request_failed_unacknowledged",failed);
                }
            }
        }catch(Exception failed){
            // Never log credentials, connection strings, XML payloads or uncontrolled vendor exception messages.
            Throwable kind=failed.getCause()==null?failed:failed.getCause();
            System.err.println("CODECO gateway stopped at "+phase+" ("+kind.getClass().getSimpleName()+"). Any failed request remains unacknowledged; inspect broker state before replay.");
            exitCode=1;
        }finally{
            if(session!=null)try{session.close();}catch(Exception ignored){}
            if(connection!=null)try{connection.close();}catch(Exception ignored){}
            if(naming!=null)try{naming.close();}catch(Exception ignored){}
        }
        if(exitCode!=0)System.exit(exitCode);
    }
    private static final class SetHelper {
        static boolean local(String host){return "127.0.0.1".equals(host)||"localhost".equalsIgnoreCase(host)||"[::1]".equals(host)||"::1".equals(host);}
    }
}
