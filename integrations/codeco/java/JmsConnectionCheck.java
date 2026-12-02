import java.util.Hashtable;
import java.util.Map;
import javax.jms.Connection;
import javax.jms.ConnectionFactory;
import javax.jms.Session;
import javax.jms.Topic;
import javax.naming.Context;
import javax.naming.InitialContext;

/** Connection and administered-object lookup only: never creates a consumer or producer. */
public final class JmsConnectionCheck {
    private static String value(String key){String v=System.getenv(key);if(v==null||v.isBlank())throw new IllegalArgumentException("missing_configuration");return v;}
    static final class CheckFailure extends Exception {
        final String phase;
        CheckFailure(String phase,Exception cause){super(cause);this.phase=phase;}
    }
    static void verify(Context context,Map<String,String> c)throws CheckFailure{
        Connection connection=null;Session session=null;String phase="CONNECTION_FACTORY_LOOKUP";
        try{
            ConnectionFactory factory=(ConnectionFactory)context.lookup(c.get("JMS_CONNECTION_FACTORY"));
            phase="REQUEST_TOPIC_LOOKUP";Topic request=(Topic)context.lookup(c.get("JMS_REQUEST_TOPIC_JNDI"));
            phase="RESPONSE_TOPIC_LOOKUP";Topic response=(Topic)context.lookup(c.get("JMS_RESPONSE_TOPIC_JNDI"));
            if(request==null||response==null)throw new IllegalArgumentException("missing_topic");
            phase="JMS_AUTHENTICATION";connection=factory.createConnection(c.get("JMS_USERNAME"),c.get("JMS_PASSWORD"));
            phase="JMS_CLIENT_ID";connection.setClientID(c.get("JMS_CLIENT_ID")+"_CHECK");
            phase="TRANSACTED_SESSION";session=connection.createSession(true,Session.SESSION_TRANSACTED);
            if(!session.getTransacted())throw new IllegalStateException("transaction_not_supported");
            session.rollback();
        }catch(Exception failed){throw new CheckFailure(phase,failed);}
        finally{
            if(session!=null)try{session.close();}catch(Exception ignored){}
            if(connection!=null)try{connection.close();}catch(Exception ignored){}
        }
    }
    public static void main(String[] args){
        InitialContext context=null;String phase="JNDI_CONTEXT";int code=1;
        try{
            Hashtable<String,String> env=new Hashtable<>();
            env.put(Context.INITIAL_CONTEXT_FACTORY,"com.pcbsys.nirvana.nSpace.NirvanaContextFactory");
            env.put(Context.PROVIDER_URL,value("JMS_PROVIDER_URL"));
            env.put(Context.SECURITY_PRINCIPAL,value("JMS_USERNAME"));
            env.put(Context.SECURITY_CREDENTIALS,value("JMS_PASSWORD"));
            context=new InitialContext(env);
            verify(context,System.getenv());
            System.out.println("CONNEXION JMS REUSSIE : JNDI, ConnectionFactory, deux topics, compte et session transactionnelle.");
            System.out.println("Aucun abonnement cree, aucun message consomme ou publie. Droits de lecture/publication a valider au test EDI.");
            code=0;
        }catch(Exception failed){
            if(failed instanceof CheckFailure){phase=((CheckFailure)failed).phase;failed=(Exception)failed.getCause();}
            System.err.println("ECHEC CONNEXION JMS : "+phase+" ("+failed.getClass().getSimpleName()+").");
        }finally{
            if(context!=null)try{context.close();}catch(Exception ignored){}
        }
        System.exit(code);
    }
}
