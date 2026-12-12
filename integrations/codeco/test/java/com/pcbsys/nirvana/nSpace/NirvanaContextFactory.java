package com.pcbsys.nirvana.nSpace;

import java.lang.reflect.Proxy;
import java.util.Hashtable;
import javax.jms.Connection;
import javax.jms.ConnectionFactory;
import javax.jms.JMSException;
import javax.jms.MessageConsumer;
import javax.jms.MessageProducer;
import javax.jms.Session;
import javax.jms.TextMessage;
import javax.jms.Topic;
import javax.jms.TopicSubscriber;
import javax.naming.Context;
import javax.naming.spi.InitialContextFactory;

/** Test-only JNDI fixture. Never packaged or used with the real vendor provider. */
public final class NirvanaContextFactory implements InitialContextFactory {
    private static Object proxy(Class<?> type,java.lang.reflect.InvocationHandler handler){
        return Proxy.newProxyInstance(type.getClassLoader(),new Class<?>[]{type},handler);
    }
    public Context getInitialContext(Hashtable<?,?> environment){
        final int[] receives={0};
        TextMessage incoming=(TextMessage)proxy(TextMessage.class,(p,m,a)->{
            switch(m.getName()){
                case "getText":return System.getenv("FAKE_REQUEST_XML");
                case "getJMSMessageID":return "ID:synthetic";
                case "getJMSCorrelationID":return null;
                default:throw new IllegalStateException("unexpected_incoming_method");
            }
        });
        TextMessage outgoing=(TextMessage)proxy(TextMessage.class,(p,m,a)->{
            if(m.getName().equals("setJMSCorrelationID"))return null;
            throw new IllegalStateException("unexpected_outgoing_method");
        });
        MessageConsumer consumer=(MessageConsumer)proxy(TopicSubscriber.class,(p,m,a)->{
            if(m.getName().equals("receive")&&receives[0]++==0)return incoming;
            throw new JMSException("synthetic_scenario_complete");
        });
        MessageProducer producer=(MessageProducer)proxy(MessageProducer.class,(p,m,a)->{
            if(m.getName().equals("setDeliveryMode"))return null;
            if(m.getName().equals("send")){System.out.println("FIXTURE_SEND");return null;}
            throw new IllegalStateException("unexpected_producer_method");
        });
        Session session=(Session)proxy(Session.class,(p,m,a)->{
            switch(m.getName()){
                case "getTransacted":return true;
                case "createDurableSubscriber":return consumer;
                case "createProducer":return producer;
                case "createTextMessage":return outgoing;
                case "commit":System.out.println("FIXTURE_COMMIT");return null;
                case "rollback":System.out.println("FIXTURE_ROLLBACK");return null;
                case "close":return null;
                default:throw new IllegalStateException("unexpected_session_method");
            }
        });
        Connection connection=(Connection)proxy(Connection.class,(p,m,a)->{
            switch(m.getName()){
                case "setClientID":case "start":case "close":return null;
                case "createSession":return session;
                default:throw new IllegalStateException("unexpected_connection_method");
            }
        });
        ConnectionFactory factory=(ConnectionFactory)proxy(ConnectionFactory.class,(p,m,a)->{
            if(m.getName().equals("createConnection"))return connection;
            throw new IllegalStateException("unexpected_factory_method");
        });
        Topic topic=(Topic)proxy(Topic.class,(p,m,a)->{throw new IllegalStateException("unexpected_topic_method");});
        return (Context)proxy(Context.class,(p,m,a)->{
            if(m.getName().equals("close"))return null;
            if(m.getName().equals("lookup"))return a[0].equals("synthetic_factory")?factory:topic;
            throw new IllegalStateException("unexpected_context_method");
        });
    }
}
