package com.marsa.zenata.reference;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
public final class LiveSourceCheck {
 public static void main(String[] args)throws Exception {
  Properties p=new Properties();try(var r=Files.newBufferedReader(Path.of(args[0]),StandardCharsets.UTF_8)){p.load(r);}
  String password=p.getProperty("freepool.api.password","");
  if(!"uquery".equals(p.getProperty("freepool.api.username")) || password.isBlank() || password.contains("${"))throw ReferenceData.fail("SOURCE_CREDENTIALS_NOT_RESOLVED");
  var env=ReferenceChecks.env(Map.of("reference.navis.username","uquery","reference.navis.password",password,"reference.navis.url","http://navis.marsamaroc.co.ma/apex/api/query?filtername=checkzps&operatorId=MARSA&complexId=MACAS&facilityId=TCC&yardId=TCC"));
  var snapshot=new NavisClient(env).fetch();
  System.out.println("LIVE_NAVIS_CHECK_OK sourceRows="+snapshot.sourceRows()+" unique="+snapshot.containers().size()+" - NO SQL CONNECTION, NO IMPORT, NO CREDENTIAL OUTPUT.");
 }
}
