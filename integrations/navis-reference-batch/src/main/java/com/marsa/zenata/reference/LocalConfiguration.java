package com.marsa.zenata.reference;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.SecureRandom;
import java.util.*;

/** Console setup keeps passwords out of command arguments and generated JARs. */
public final class LocalConfiguration {
    private LocalConfiguration(){ }
    public static void configure(String[] args)throws Exception {
        Console console=System.console();if(console==null)throw ReferenceData.fail("Lancer CONFIGURER.cmd dans une console Windows.");
        Path file=Path.of("config/local.properties").toAbsolutePath();Files.createDirectories(file.getParent());
        Properties p=new Properties();if(Files.exists(file))try(Reader r=Files.newBufferedReader(file,StandardCharsets.UTF_8)){p.load(r);}
        if(args.length==3 && args[1].equals("--reuse-freepool")){
            Properties old=new Properties();try(Reader r=Files.newBufferedReader(Path.of(args[2]),StandardCharsets.UTF_8)){old.load(r);}
            String user=old.getProperty("freepool.api.username",""),password=old.getProperty("freepool.api.password","");
            if(!user.equals("uquery") || password.isBlank() || password.contains("${"))throw ReferenceData.fail("Configuration Freepool non resolue : renseigner le mot de passe Navis localement.");
            p.setProperty("reference.navis.username",user);p.setProperty("reference.navis.password",password);
        }
        secret(console,p,"reference.navis.password","Mot de passe Navis uquery (Entree = conserver si deja configure) : ");
        secret(console,p,"reference.sql.password","Mot de passe SQL toszps (Entree = conserver si deja configure) : ");
        p.putIfAbsent("reference.navis.username","uquery");p.putIfAbsent("reference.sql.username","toszps");
        p.putIfAbsent("reference.schedule.enabled","false");p.putIfAbsent("reference.schedule.cron","0 0 2 * * *");p.putIfAbsent("reference.schedule.zone","Africa/Casablanca");
        if(!p.containsKey("reference.api.key")){byte[] bytes=new byte[32];new SecureRandom().nextBytes(bytes);p.setProperty("reference.api.key",Base64.getUrlEncoder().withoutPadding().encodeToString(bytes));}
        Path temp=Files.createTempFile(file.getParent(),"reference-",".tmp");
        try {
            protect(temp);
            // OutputStream writes ASCII + Unicode escapes, compatible with both Java
            // Properties and Spring's properties-file loader, including accented passwords.
            writeProperties(temp,p);
            Files.move(temp,file,StandardCopyOption.REPLACE_EXISTING,StandardCopyOption.ATOMIC_MOVE);
        }finally{Files.deleteIfExists(temp);}
        console.printf("Configuration locale enregistree avec acces limite au compte Windows courant. Aucun mot de passe affiche.%n");
    }
    static void writeProperties(Path file,Properties values)throws IOException {
        try(OutputStream output=Files.newOutputStream(file)){values.store(output,"Configuration locale privee - ne pas partager");}
    }
    private static void secret(Console console,Properties p,String key,String prompt){char[] value=console.readPassword(prompt);if(value!=null && value.length>0){p.setProperty(key,new String(value));Arrays.fill(value,'\0');}if(p.getProperty(key,"").isBlank())throw ReferenceData.fail("VALEUR_REQUISE_"+key);}
    private static void protect(Path file)throws Exception {
        if(!System.getProperty("os.name").startsWith("Windows")){Files.setPosixFilePermissions(file,java.nio.file.attribute.PosixFilePermissions.fromString("rw-------"));return;}
        Process identity=new ProcessBuilder("whoami.exe","/user","/fo","csv","/nh").redirectError(ProcessBuilder.Redirect.DISCARD).start();
        String text=new String(identity.getInputStream().readAllBytes(),StandardCharsets.UTF_8);if(identity.waitFor()!=0)throw ReferenceData.fail("WINDOWS_IDENTITY_UNAVAILABLE");
        var matcher=java.util.regex.Pattern.compile("S-1-[0-9-]+").matcher(text);if(!matcher.find())throw ReferenceData.fail("WINDOWS_IDENTITY_UNAVAILABLE");
        Process acl=new ProcessBuilder("icacls.exe",file.toString(),"/inheritance:r","/grant:r","*"+matcher.group()+":(F)").redirectOutput(ProcessBuilder.Redirect.DISCARD).redirectError(ProcessBuilder.Redirect.DISCARD).start();
        if(acl.waitFor()!=0)throw ReferenceData.fail("PRIVATE_FILE_ACL_FAILED");
    }
}
