import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.Map;

public final class GatewayLauncherChecks {
    private static int assertions;
    private static void check(boolean ok){assertions++;if(!ok)throw new IllegalStateException("assertion_failed");}
    private static void rejected(Map<String,String> c){try{GatewayLauncher.validate(c);throw new IllegalStateException("accepted");}catch(IllegalArgumentException expected){assertions++;}}
    public static void main(String[] args)throws Exception{
        Map<String,String> c=GatewayLauncher.defaults();GatewayLauncher.validate(c);
        Path file=Path.of(args[0]);GatewayLauncher.save(file,c);
        check(GatewayLauncher.load(file).equals(c));
        String text=Files.readString(file);check(!text.contains("JMS_PASSWORD="));check(!text.contains("CODECO_API_TOKEN="));
        Map<String,String> bad=new LinkedHashMap<>(c);bad.put("JMS_PASSWORD","synthetic-not-a-secret");rejected(bad);
        bad=new LinkedHashMap<>(c);bad.put("CODECO_API_TOKEN","synthetic-not-a-secret");rejected(bad);
        bad=new LinkedHashMap<>(c);bad.put("JMS_PROVIDER_URL","nsp://user:secret@172.17.18.122:9000");rejected(bad);
        bad=new LinkedHashMap<>(c);bad.put("CODECO_API_URL","http://192.0.2.20:8794/internal/codeco/responses");rejected(bad);
        bad=new LinkedHashMap<>(c);bad.put("CODECO_API_URL",c.get("CODECO_API_URL")+"?token=synthetic");rejected(bad);
        bad=new LinkedHashMap<>(c);bad.put("JMS_CLIENT_ID","has spaces");rejected(bad);
        bad=new LinkedHashMap<>(c);bad.put("JMS_RESPONSE_TOPIC_JNDI","topic\nother");rejected(bad);
        GatewayLauncher.save(file,c);check(GatewayLauncher.load(file).equals(c));
        Files.writeString(file,text+"\nJMS_PASSWORD=synthetic\n");
        try{GatewayLauncher.load(file);throw new IllegalStateException("accepted_secret");}catch(IllegalArgumentException expected){assertions++;}
        Files.delete(file);
        for(String name:new String[]{"javax.jms.ConnectionFactory","com.pcbsys.nirvana.nJMS.ConnectionFactoryImpl","com.pcbsys.nirvana.nSpace.NirvanaContextFactory"}){
            Class.forName(name,false,GatewayLauncherChecks.class.getClassLoader());assertions++;
        }
        System.out.println("PASS: "+assertions+" configuration, secret separation and supplied JMS class-loading assertions. No broker contacted.");
    }
}
