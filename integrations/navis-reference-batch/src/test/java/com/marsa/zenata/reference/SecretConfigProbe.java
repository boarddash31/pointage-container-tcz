package com.marsa.zenata.reference;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import org.springframework.boot.env.PropertiesPropertySourceLoader;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.env.StandardEnvironment;
public class SecretConfigProbe {
 public static void main(String[] args)throws Exception {
  Path path=Files.createTempFile("reference-config-fixture-",".properties");
  try{
   for(var fixture:Map.of("ascii","fixture!#:=\\pwd","unicode","fixtureé€漢字","placeholder","fixture${java.version}" ).entrySet()){
    Properties p=new Properties();p.setProperty("reference.sql.password",fixture.getValue());try(var w=Files.newBufferedWriter(path,StandardCharsets.UTF_8)){p.store(w,"fixture");}
    var env=new StandardEnvironment();for(var source:new PropertiesPropertySourceLoader().load("fixture",new FileSystemResource(path)))env.getPropertySources().addFirst(source);
    System.out.println(fixture.getKey()+"_preserved="+fixture.getValue().equals(env.getProperty("reference.sql.password")));
   }
  }finally{Files.deleteIfExists(path);}
 }
}
