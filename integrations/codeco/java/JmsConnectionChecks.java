import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import javax.jms.Connection;
import javax.jms.ConnectionFactory;
import javax.jms.Session;
import javax.jms.Topic;
import javax.naming.Context;
import javax.naming.NameNotFoundException;

/** Offline contract check with proxies only, never the vendor InitialContext. */
public final class JmsConnectionChecks {
    private static int assertions;
    private static void check(boolean ok){assertions++;if(!ok)throw new IllegalStateException("assertion_failed");}
    private static Object proxy(Class<?> type,java.lang.reflect.InvocationHandler handler){return Proxy.newProxyInstance(type.getClassLoader(),new Class<?>[]{type},handler);}
    public static void main(String[] args)throws Exception{
        List<String> calls=new ArrayList<>();Map<String,String> c=GatewayLauncher.defaults();c.put("JMS_PASSWORD","synthetic-test-password");
        Topic topic=(Topic)proxy(Topic.class,(p,m,a)->{throw new IllegalStateException("topic_method_not_expected");});
        Session session=(Session)proxy(Session.class,(p,m,a)->{
            calls.add("session."+m.getName());
            switch(m.getName()){case "getTransacted":return true;case "rollback":case "close":return null;default:throw new IllegalStateException("forbidden_session_method");}
        });
        Connection connection=(Connection)proxy(Connection.class,(p,m,a)->{
            calls.add("connection."+m.getName());
            switch(m.getName()){
                case "setClientID":check((c.get("JMS_CLIENT_ID")+"_CHECK").equals(a[0]));return null;
                case "createSession":check(Boolean.TRUE.equals(a[0]));return session;
                case "close":return null;
                default:throw new IllegalStateException("forbidden_connection_method");
            }
        });
        ConnectionFactory factory=(ConnectionFactory)proxy(ConnectionFactory.class,(p,m,a)->{
            check("createConnection".equals(m.getName()));check(c.get("JMS_USERNAME").equals(a[0]));check(c.get("JMS_PASSWORD").equals(a[1]));
            calls.add("factory.createConnection");return connection;
        });
        Context context=(Context)proxy(Context.class,(p,m,a)->{
            if(!m.getName().equals("lookup"))throw new IllegalStateException("forbidden_context_method");
            calls.add("lookup."+a[0]);
            if(a[0].equals(c.get("JMS_CONNECTION_FACTORY")))return factory;
            if(a[0].equals(c.get("JMS_REQUEST_TOPIC_JNDI"))||a[0].equals(c.get("JMS_RESPONSE_TOPIC_JNDI")))return topic;
            throw new NameNotFoundException();
        });
        JmsConnectionCheck.verify(context,c);
        check(calls.contains("session.rollback"));check(calls.contains("session.close"));check(calls.contains("connection.close"));
        check(calls.stream().noneMatch(s->s.contains("createConsumer")||s.contains("createProducer")||s.contains("createDurableSubscriber")||s.contains(".start")));
        Context missing=(Context)proxy(Context.class,(p,m,a)->{throw new NameNotFoundException("synthetic-private-message");});
        try{JmsConnectionCheck.verify(missing,c);throw new IllegalStateException("accepted_missing_factory");}
        catch(JmsConnectionCheck.CheckFailure expected){check(expected.phase.equals("CONNECTION_FACTORY_LOOKUP"));}
        Context missingTopic=(Context)proxy(Context.class,(p,m,a)->{if(a[0].equals(c.get("JMS_CONNECTION_FACTORY")))return factory;throw new NameNotFoundException();});
        try{JmsConnectionCheck.verify(missingTopic,c);throw new IllegalStateException("accepted_missing_topic");}
        catch(JmsConnectionCheck.CheckFailure expected){check(expected.phase.equals("REQUEST_TOPIC_LOOKUP"));}
        System.out.println("PASS: "+assertions+" offline JMS connection checks; no consumer/producer/subscription. No broker contacted.");
    }
}
