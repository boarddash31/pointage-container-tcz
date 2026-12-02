import java.io.Console;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Properties;
import java.util.concurrent.TimeUnit;

/** Windows console launcher: connection settings only on disk, credentials only in the child environment. */
public final class GatewayLauncher {
    private static final Path CONFIG=Path.of("gateway.properties");
    static Map<String,String> defaults(){
        Map<String,String> c=new LinkedHashMap<>();
        c.put("JMS_PROVIDER_URL","nsp://172.17.18.122:9000");
        c.put("JMS_CONNECTION_FACTORY","local_um");
        c.put("JMS_USERNAME","Administrator");
        c.put("JMS_CLIENT_ID","ZENATA_ZPS_CODECO_208");
        c.put("JMS_SUBSCRIPTION_NAME","ZENATA_ZPS_CODECO_MSC");
        c.put("JMS_REQUEST_TOPIC_JNDI","logistic/outgoingMessagesRequest/xmlOutgoingMessagesRequestTopic");
        c.put("JMS_RESPONSE_TOPIC_JNDI","logistic/containerDepartureConfirmationMessage/xmlContainerDepartureConfirmationMessageTopic");
        c.put("CODECO_API_URL","http://127.0.0.1:8794/internal/codeco/responses");
        return c;
    }
    static void validate(Map<String,String> c){
        for(String key:defaults().keySet()){
            String value=c.get(key);
            if(value==null||value.isBlank()||value.length()>512||value.indexOf('\n')>=0||value.indexOf('\r')>=0)
                throw new IllegalArgumentException("configuration_field");
        }
        URI broker=URI.create(c.get("JMS_PROVIDER_URL"));
        if(!java.util.Set.of("nsp","nsps").contains(broker.getScheme())||broker.getHost()==null||broker.getPort()<1||broker.getPort()>65535||
            broker.getUserInfo()!=null||broker.getRawQuery()!=null||broker.getRawFragment()!=null||
            (broker.getPath()!=null&&!broker.getPath().isEmpty()))throw new IllegalArgumentException("broker_url");
        URI api=URI.create(c.get("CODECO_API_URL"));
        if(!"http".equals(api.getScheme())||api.getHost()==null||!java.util.Set.of("127.0.0.1","localhost","[::1]","::1").contains(api.getHost())||
            api.getUserInfo()!=null||api.getRawQuery()!=null||api.getRawFragment()!=null||
            !"/internal/codeco/responses".equals(api.getPath()))throw new IllegalArgumentException("local_api_url");
        for(String key:new String[]{"JMS_CLIENT_ID","JMS_SUBSCRIPTION_NAME"})
            if(!c.get(key).matches("[A-Za-z0-9_.-]{1,100}"))throw new IllegalArgumentException("subscription_name");
        if(c.containsKey("JMS_PASSWORD")||c.containsKey("CODECO_API_TOKEN"))throw new IllegalArgumentException("secret_on_disk");
    }
    static Map<String,String> load(Path file) throws Exception {
        if(!Files.isRegularFile(file))throw new IllegalArgumentException("configuration_missing");
        Properties p=new Properties();try(InputStream in=Files.newInputStream(file)){p.load(in);}
        Map<String,String> c=new LinkedHashMap<>();
        for(String key:p.stringPropertyNames()){
            if(!defaults().containsKey(key))throw new IllegalArgumentException("unknown_configuration_key");
            c.put(key,p.getProperty(key));
        }
        validate(c);return c;
    }
    static void save(Path file,Map<String,String> c) throws Exception {
        validate(c);Properties p=new Properties();p.putAll(c);
        Path temp=Files.createTempFile(file.toAbsolutePath().getParent(),"gateway-",".tmp");
        try{
            try(OutputStream out=Files.newOutputStream(temp)){p.store(out,"CODECO ZPS - connection settings only. No password or HTTP token.");}
            Files.move(temp,file,StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);
        }finally{Files.deleteIfExists(temp);}
    }
    private static String secret(Console console,String prompt,int min){
        char[] chars=console.readPassword("%s",prompt);
        if(chars==null)throw new IllegalArgumentException("input_cancelled");
        try{
            if(chars.length<min||chars.length>4096)throw new IllegalArgumentException("secret_length");
            for(char c:chars)if(c=='\r'||c=='\n'||c==0)throw new IllegalArgumentException("secret_characters");
            return new String(chars);
        }finally{Arrays.fill(chars,'\0');}
    }
    private static int child(Map<String,String> c,boolean check) throws Exception {
        String java=Path.of(System.getProperty("java.home"),"bin","java.exe").toString();
        if(!Files.isRegularFile(Path.of(java)))java=Path.of(System.getProperty("java.home"),"bin","java").toString();
        ProcessBuilder pb=new ProcessBuilder(java,"-cp",System.getProperty("java.class.path"),check?"JmsConnectionCheck":"CodecoGateway");
        // Never let an inherited password, API token or unrelated JMS override replace the entered configuration.
        pb.environment().keySet().removeIf(key->key.startsWith("JMS_")||key.startsWith("CODECO_"));
        pb.environment().putAll(c);pb.redirectErrorStream(true);pb.redirectInput(ProcessBuilder.Redirect.INHERIT);
        Files.createDirectories(Path.of("logs"));
        String stamp=DateTimeFormatter.ofPattern("uuuuMMdd-HHmmss-SSS").withZone(ZoneOffset.UTC).format(Instant.now());
        Path log=Path.of("logs",(check?"connexion-":"passerelle-")+stamp+"-"+ProcessHandle.current().pid()+".log");
        System.out.println("Journal : "+log.toAbsolutePath());
        Process process=pb.start();
        Thread shutdown=new Thread(()->{process.destroy();try{if(!process.waitFor(3,TimeUnit.SECONDS))process.destroyForcibly();}catch(InterruptedException e){process.destroyForcibly();}},"jms-shutdown");
        Runtime.getRuntime().addShutdownHook(shutdown);
        try(OutputStream output=Files.newOutputStream(log)){
            Thread pump=new Thread(()->{
                try(InputStream in=process.getInputStream()){
                    byte[] bytes=new byte[4096];int n;
                    while((n=in.read(bytes))!=-1){System.out.write(bytes,0,n);System.out.flush();output.write(bytes,0,n);output.flush();}
                }catch(Exception ignored){process.destroy();}
            },"jms-log");pump.start();
            if(check&&!process.waitFor(60,TimeUnit.SECONDS)){
                System.out.println("ECHEC : delai de connexion depasse (60 secondes).");
                process.destroy();if(!process.waitFor(3,TimeUnit.SECONDS))process.destroyForcibly();
                process.waitFor();pump.join();return 1;
            }
            int code=process.waitFor();pump.join();return code;
        }finally{
            process.destroy();Runtime.getRuntime().removeShutdownHook(shutdown);
            c.remove("JMS_PASSWORD");c.remove("CODECO_API_TOKEN");
        }
    }
    public static void main(String[] args){
        int code=1;
        try{
            if(args.length!=1||!java.util.Set.of("configure","check","run").contains(args[0]))throw new IllegalArgumentException("mode");
            if(Runtime.version().feature()<17)throw new IllegalArgumentException("java17_required");
            Console console=System.console();if(console==null)throw new IllegalArgumentException("interactive_console_required");
            String mode=args[0];
            Map<String,String> c=Files.exists(CONFIG)?load(CONFIG):defaults();
            if(mode.equals("configure")){
                System.out.println("CONFIGURATION JMS ZPS - Entree conserve la valeur proposee. Aucun secret enregistre.");
                for(String key:defaults().keySet()){
                    String value=console.readLine("%s [%s] : ",key,c.get(key));
                    if(value==null)throw new IllegalArgumentException("input_cancelled");
                    if(!value.isBlank())c.put(key,value.trim());
                }
                save(CONFIG,c);System.out.println("CONFIGURATION ENREGISTREE : "+CONFIG.toAbsolutePath());code=0;
            }else{
                if(!Files.isRegularFile(CONFIG))throw new IllegalArgumentException("configuration_missing");
                if(mode.equals("run")){
                    System.out.println("Ce lancement souscrit aux requetes JMS et peut publier les reponses CODECO vers webMethods.");
                    String answer=console.readLine("Saisir LANCER pour demarrer (autre saisie = annulation) : ");
                    if(!"LANCER".equals(answer)){System.out.println("Lancement annule.");return;}
                }else System.out.println("TEST CONNEXION : aucun abonnement, aucune consommation, aucune publication.");
                c.put("JMS_PASSWORD",secret(console,"Mot de passe JMS (saisie masquee) : ",1));
                if(mode.equals("run"))c.put("CODECO_API_TOKEN",secret(console,"Jeton HTTP de l'API CODECO deja lancee (32 caracteres minimum) : ",32));
                code=child(c,mode.equals("check"));
            }
        }catch(Exception failed){
            String safe=failed.getClass().getSimpleName();
            if(java.util.Set.of("mode","java17_required","interactive_console_required","input_cancelled","secret_length","secret_characters","configuration_missing","unknown_configuration_key","configuration_field","broker_url","local_api_url","subscription_name","secret_on_disk").contains(String.valueOf(failed.getMessage())))safe=failed.getMessage();
            System.err.println("ETAPE JMS NON VALIDEE ("+safe+"). Consulter LIRE-MOI.txt. Aucun secret affiche.");
        }
        if(code!=0)System.exit(code);
    }
}
