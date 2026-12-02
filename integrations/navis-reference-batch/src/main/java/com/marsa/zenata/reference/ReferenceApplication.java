package com.marsa.zenata.reference;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Map;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.core.env.Environment;
import org.springframework.http.ResponseEntity;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.web.bind.annotation.*;

@SpringBootApplication
@EnableScheduling
public class ReferenceApplication {
    public static void main(String[] args)throws Exception {
        if(args.length>0 && args[0].equals("--configure")){LocalConfiguration.configure(args);return;}
        SpringApplication.run(ReferenceApplication.class,args);
    }
    @Bean NavisClient source(Environment env){return new NavisClient(env);}
    @Bean ReferencePublisher target(Environment env){return new ReferencePublisher(env);}
    @Bean BatchService batch(NavisClient source,ReferencePublisher target){return new BatchService(source,target);}
    @Bean ApplicationRunner mode(Environment env,NavisClient source,BatchService batch,ConfigurableApplicationContext context){return args->{
        String mode=env.getProperty("reference.mode","serve");
        if(mode.equals("serve"))return;
        int code=0;
        try {
            if(mode.equals("check-source")){
                var snapshot=source.fetch();System.out.println("NAVIS_CHECK_OK rows="+snapshot.sourceRows()+" unique="+snapshot.containers().size()+" - aucune connexion SQL, aucun import.");
            }else if(mode.equals("check-sql")){SqlConnections.check(env);}
            else if(mode.equals("once")){batch.run();}
            else throw ReferenceData.fail("MODE_INVALID");
        }catch(Exception e){System.err.println("CONTROLE_ECHOUE "+e.getMessage());code=1;}
        final int exit=code;SpringApplication.exit(context,()->exit);
        if(exit!=0)System.exit(exit);
    };}

    @RestController
    static class Api {
        private final Environment env;private final BatchService batch;
        Api(Environment env,BatchService batch){this.env=env;this.batch=batch;}
        private void authorize(String key){
            String expected=SecretValues.get(env,"reference.api.key","NAVIS_REFERENCE_API_KEY");
            if(expected.length()<32 || key==null || !MessageDigest.isEqual(expected.getBytes(StandardCharsets.UTF_8),key.getBytes(StandardCharsets.UTF_8)))throw ReferenceData.fail("ACCESS_DENIED");
        }
        @GetMapping("/api/reference/status")
        Object status(@RequestHeader(value="X-Reference-Key",required=false)String key){authorize(key);return Map.of("job",batch.status(),"scheduleEnabled",env.getProperty("reference.schedule.enabled",Boolean.class,false),"zone",env.getProperty("reference.schedule.zone"),"cron",env.getProperty("reference.schedule.cron"));}
        @PostMapping("/api/reference/run")
        Object run(@RequestHeader(value="X-Reference-Key",required=false)String key){authorize(key);return batch.run();}
        @ExceptionHandler(IllegalStateException.class)
        ResponseEntity<?> error(IllegalStateException e){String code=e.getMessage();return ResponseEntity.status(code.equals("ACCESS_DENIED")?403:code.equals("IMPORT_BUSY")?409:503).body(Map.of("error",code));}
        @Scheduled(cron="${reference.schedule.cron}",zone="${reference.schedule.zone}")
        void nightly(){if(env.getProperty("reference.mode","serve").equals("serve") && env.getProperty("reference.schedule.enabled",Boolean.class,false))try{batch.run();}catch(IllegalStateException ignored){/* sanitized status and file log already recorded */}}
    }
}
