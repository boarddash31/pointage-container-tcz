package com.marsa.zenata.reference;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.sql.*;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import org.springframework.core.env.*;
import static com.marsa.zenata.reference.ReferenceData.*;

/** Network-free checks except own loopback HTTP fixture; never opens a production JDBC URL. */
public final class ReferenceChecks {
    private static int checks;
    static void verify(boolean condition,String message){if(!condition)throw new AssertionError(message);checks++;}
    static void rejects(Runnable work,String code){try{work.run();throw new AssertionError("Expected rejection: "+code);}catch(IllegalStateException e){verify(e.getMessage().startsWith(code),"Unexpected failure "+e.getMessage());}}
    static String xml(String columns,String rows,int count){return "<query-response><data-table filter=\"checkzps\" count=\""+count+"\"><columns>"+columns+"</columns><rows>"+rows+"</rows></data-table></query-response>";}
    static String columns(){return "<column>Unit Nbr</column><column>Line Op</column><column>Type Length</column><column>Type ISO</column>";}
    static String row(String key,String tc,String line,String length,String iso){return "<row primary-key=\""+key+"\"><field>"+tc+"</field><field>"+line+"</field><field>"+length+"</field><field>"+iso+"</field></row>";}
    static Snapshot parse(String xml){return new NavisXml().parse(new ByteArrayInputStream(xml.getBytes(StandardCharsets.UTF_8)),Instant.parse("2026-11-25T01:00:00Z"),200000);}
    static StandardEnvironment env(Map<String,Object> values){StandardEnvironment env=new StandardEnvironment();env.getPropertySources().addFirst(new MapPropertySource("fixture",values));return env;}
    static int scalar(String url,String sql)throws Exception{try(Connection c=DriverManager.getConnection(url);Statement s=c.createStatement();ResultSet r=s.executeQuery(sql)){r.next();return r.getInt(1);}}
    static String text(String url,String sql)throws Exception{try(Connection c=DriverManager.getConnection(url);Statement s=c.createStatement();ResultSet r=s.executeQuery(sql)){r.next();return r.getString(1);}}
    public static void main(String[] args)throws Exception {
        String valid=xml(columns(),row("1","TEST0000001","MSC","40'","45G1"),1);
        Snapshot first=parse(valid);verify(first.containers().get(0).lengthFeet()==40,"45G1 must mean40 feet");verify(first.containers().get(0).lineOperator().equals("MSC"),"Line op mapping");
        String swapped=xml("<column>Type ISO</column><column>Type Length</column><column>Unit Nbr</column><column>Line Op</column>","<row primary-key=\"1\"><field>22G1</field><field>20'</field><field>TEST0000001</field><field>ONE</field></row>",1);
        verify(parse(swapped).containers().get(0).lineOperator().equals("ONE"),"Headers drive mapping");
        rejects(()->parse(valid.replace("count=\"1\"","count=\"2\"")),"XML_INCOMPLETE");
        rejects(()->parse(valid.substring(0,valid.length()-15)),"XML_INVALID_OR_TRUNCATED");
        rejects(()->parse(xml(columns(),"",0)),"XML_COUNT_INVALID");
        rejects(()->parse(valid.replace("40'","20'")),"XML_LENGTH_ISO_CONFLICT");
        rejects(()->parse(valid.replace("checkzps","different")),"XML_FILTER_INVALID");
        rejects(()->parse("<!DOCTYPE query-response [<!ENTITY e SYSTEM 'file:///do-not-read'>]>"+valid),"XML_DTD_FORBIDDEN");
        String two=row("1","TEST0000001","MSC","40'","45G1")+row("2","TEST0000001","MSC","40'","45G1");
        verify(parse(xml(columns(),two,2)).containers().size()==1,"Identical duplicate unit histories collapse");
        rejects(()->parse(xml(columns(),two.replace("<field>MSC</field>","<field>ONE</field>")+row("3","TEST0000001","MSC","40'","45G1"),3)),"XML_CONFLICTING");
        rejects(()->parse(xml(columns(),two.replace("primary-key=\"2\"","primary-key=\"1\""),2)),"XML_UNIT_KEY_INVALID");
        rejects(()->parse(valid.replace("Type ISO","Line Op")),"XML_DUPLICATE_COLUMN");
        http(valid);
        database(first);
        secrets();
        transactionOrder(first);
        System.out.println("REFERENCE_CHECKS_OK assertions="+checks+"; XML, HTTP, cumulative persistence, changes and rollback. No production access.");
    }
    private static void transactionOrder(Snapshot snapshot)throws Exception {
        String url=databaseSchema();boolean[] state={false,false,false};
        ReferencePublisher publisher=new ReferencePublisher(()->{
            Connection actual=DriverManager.getConnection(url);
            return (Connection)java.lang.reflect.Proxy.newProxyInstance(ReferenceChecks.class.getClassLoader(),new Class<?>[]{Connection.class},(p,m,a)->{
                if(m.getName().equals("getCatalog"))return "toszps";
                if(m.getName().equals("getMetaData"))return java.lang.reflect.Proxy.newProxyInstance(ReferenceChecks.class.getClassLoader(),new Class<?>[]{DatabaseMetaData.class},(x,y,z)->y.getName().equals("getDatabaseProductName")?"Microsoft SQL Server":null);
                if(m.getName().equals("prepareStatement")){verify(state[1],"Native lock acquired before publication");throw new SQLException("Fixture stop after lock","fixture",777);}
                if(m.getName().equals("rollback"))state[2]=true;
                if(m.getName().equals("createStatement")){
                    Statement statement=actual.createStatement();
                    return java.lang.reflect.Proxy.newProxyInstance(ReferenceChecks.class.getClassLoader(),new Class<?>[]{Statement.class},(x,y,z)->{
                        if(y.getName().equals("executeQuery")&&((String)z[0]).contains("sp_getapplock")){
                            verify(state[0],"Real schema table SELECT must precede transaction-owned lock");state[1]=true;boolean[] read={false};
                            return java.lang.reflect.Proxy.newProxyInstance(ReferenceChecks.class.getClassLoader(),new Class<?>[]{ResultSet.class},(r,n,b)->{if(n.getName().equals("next")){boolean v=!read[0];read[0]=true;return v;}if(n.getName().equals("getInt"))return 0;return null;});
                        }
                        try{Object result=y.invoke(statement,z);if(y.getName().equals("executeQuery")&&((String)z[0]).contains("navis_reference_schema"))state[0]=true;return result;}catch(java.lang.reflect.InvocationTargetException e){throw e.getCause();}
                    });
                }
                try{return m.invoke(actual,a);}catch(java.lang.reflect.InvocationTargetException e){throw e.getCause();}
            });
        },true);
        rejects(()->publisher.publish(snapshot),"SQL_PUBLICATION_FAILED_777");
        verify(state[0]&&state[1]&&state[2],"Started transaction and acquired lock roll back after later error");
    }
    private static void secrets()throws Exception {
        java.nio.file.Path file=java.nio.file.Files.createTempFile("reference-secret-fixture-",".properties");
        final String[] expected={null};
        Driver driver=new Driver(){
            public boolean acceptsURL(String url){return url.startsWith("jdbc:reference-fixture:");}
            public Connection connect(String url,Properties info)throws SQLException{
                if(!acceptsURL(url))return null;
                if(!Objects.equals(info.getProperty("password"),expected[0]))throw new SQLException("Fixture secret mismatch");
                verify(info.getProperty("user").equals("toszps"),"Correct SQL login reaches JDBC");
                return (Connection)java.lang.reflect.Proxy.newProxyInstance(getClass().getClassLoader(),new Class<?>[]{Connection.class},(proxy,method,args)->null);
            }
            public DriverPropertyInfo[] getPropertyInfo(String u,Properties p){return new DriverPropertyInfo[0];}
            public int getMajorVersion(){return 1;}public int getMinorVersion(){return 0;}public boolean jdbcCompliant(){return false;}
            public java.util.logging.Logger getParentLogger(){return java.util.logging.Logger.getGlobal();}
        };
        DriverManager.registerDriver(driver);
        try {
            for(String password:List.of("fixture!#:=\\pwd","fixtureé€漢字","fixture${java.version}"," fixture spaced ")){
                expected[0]=password;
                Properties values=new Properties();values.setProperty("reference.sql.password",password);values.setProperty("reference.sql.url","jdbc:reference-fixture:test");values.setProperty("reference.sql.username","toszps");
                LocalConfiguration.writeProperties(file,values);
                var environment=new StandardEnvironment();
                for(var source:new org.springframework.boot.env.PropertiesPropertySourceLoader().load("fixture",new org.springframework.core.io.FileSystemResource(file)))environment.getPropertySources().addFirst(source);
                verify(SecretValues.get(environment,"reference.sql.password","UNUSED_FIXTURE_VARIABLE").equals(password),"Console storage and Spring preserve the literal secret");
                try(Connection connection=SqlConnections.open(environment)){verify(connection!=null,"Actual JDBC receives unchanged password");}
            }
        }finally{DriverManager.deregisterDriver(driver);java.nio.file.Files.deleteIfExists(file);}
    }
    private static void http(String valid)throws Exception {
        HttpServer server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);AtomicInteger redirected=new AtomicInteger();
        server.createContext("/ok",exchange->{String expected="Basic "+Base64.getEncoder().encodeToString("fixture:fixture-secret".getBytes(StandardCharsets.UTF_8));if(!expected.equals(exchange.getRequestHeaders().getFirst("Authorization")))throw new AssertionError("Basic authentication missing");byte[] body=valid.getBytes(StandardCharsets.UTF_8);exchange.sendResponseHeaders(200,body.length);exchange.getResponseBody().write(body);exchange.close();});
        server.createContext("/redirect",exchange->{exchange.getResponseHeaders().add("Location","/target");exchange.sendResponseHeaders(302,-1);exchange.close();});
        server.createContext("/target",exchange->{redirected.incrementAndGet();exchange.sendResponseHeaders(500,-1);exchange.close();});
        server.start();
        try {
            String base="http://127.0.0.1:"+server.getAddress().getPort();Map<String,Object> config=new HashMap<>(Map.of("reference.navis.url",base+"/ok","reference.navis.username","fixture","reference.navis.password","fixture-secret"));
            verify(new NavisClient(env(config)).fetch().sourceRows()==1,"Actual HTTP XML fetch");
            String batchUrl=databaseSchema();
            BatchService batch=new BatchService(new NavisClient(env(config)),new ReferencePublisher(()->DriverManager.getConnection(batchUrl),false));
            verify(batch.run().inserted()==1,"Real Spring Batch tasklet publishes first snapshot");
            verify(batch.run().observedExisting()==1,"Second full execution reuses accumulated TC");
            verify(batch.status().get("state").equals("COMPLETED"),"Batch status confirms completion");
            config.put("reference.navis.max-bytes",16);rejects(()->new NavisClient(env(config)).fetch(),"NAVIS_CONNECTION_FAILED");
            config.remove("reference.navis.max-bytes");config.put("reference.navis.url",base+"/redirect");rejects(()->new NavisClient(env(config)).fetch(),"NAVIS_HTTP_302");verify(redirected.get()==0,"Redirect must not forward credentials");
        }finally{server.stop(0);}
    }
    private static void database(Snapshot initial)throws Exception {
        String url=databaseSchema();
        ReferencePublisher publisher=new ReferencePublisher(()->DriverManager.getConnection(url),false);
        var a=publisher.publish(initial);verify(a.inserted()==1,"First insert");
        var b=publisher.publish(new Snapshot(initial.fetchedAt().plusSeconds(60),1,List.of(new Container("TEST0000002","2","ONE",20,"22G1"))));
        verify(b.inserted()==1 && scalar(url,"SELECT COUNT(*) FROM dbo.container_reference")==2,"Absent TC is retained");
        verify(text(url,"SELECT line_operator FROM dbo.container_reference WHERE container_number='TEST0000001'").equals("MSC"),"Retained operator");
        var c=publisher.publish(new Snapshot(initial.fetchedAt().plusSeconds(120),1,List.of(new Container("TEST0000001","3","CMACGM",40,"45G0"))));
        verify(c.changed()==1 && c.observedExisting()==1,"Ownership/ISO change counted");
        verify(scalar(url,"SELECT COUNT(*) FROM dbo.container_reference_changes")==1,"Change history retained");
        rejects(()->publisher.publish(initial),"OLDER_SNAPSHOT_REFUSED");
        rejects(()->publisher.publish(new Snapshot(initial.fetchedAt().plusSeconds(180),10,List.of(new Container("TEST0000001","4","MSC",20,"22G1"),new Container("TEST0000003","5","MSC",20,"22G1")))),"SQL_PUBLICATION_FAILED");
        verify(scalar(url,"SELECT COUNT(*) FROM dbo.container_reference")==2,"Failed publication rolled back insert");
        verify(text(url,"SELECT line_operator FROM dbo.container_reference WHERE container_number='TEST0000001'").equals("CMACGM"),"Failed publication rolled back update");
        verify(scalar(url,"SELECT COUNT(*) FROM dbo.container_reference_changes")==1,"Failed publication rolled back history");
        verify(scalar(url,"SELECT COUNT(*) FROM dbo.container_reference_imports")==3,"Only committed snapshots published");
    }
    private static String databaseSchema()throws Exception {
        String url="jdbc:h2:mem:reference_"+UUID.randomUUID()+";MODE=MSSQLServer;DB_CLOSE_DELAY=-1";
        try(Connection c=DriverManager.getConnection(url);Statement s=c.createStatement()){
            s.execute("CREATE SCHEMA IF NOT EXISTS dbo");
            s.execute("CREATE TABLE dbo.navis_reference_schema(id int PRIMARY KEY,version int)");s.execute("INSERT INTO dbo.navis_reference_schema VALUES(1,1)");
            s.execute("CREATE TABLE dbo.container_reference(container_number nvarchar(11) PRIMARY KEY,navis_key nvarchar(20),line_operator nvarchar(64),length_feet smallint,iso_code nvarchar(4),first_seen_at_utc timestamp,last_seen_at_utc timestamp,last_import_id varchar(36))");
            s.execute("CREATE TABLE dbo.container_reference_imports(id varchar(36) PRIMARY KEY,fetched_at_utc timestamp,published_at_utc timestamp,source_filter varchar(40),source_rows int CHECK(source_rows<10),unique_containers int,inserted_count int,observed_existing_count int,changed_count int)");
            s.execute("CREATE TABLE dbo.container_reference_changes(id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,import_id varchar(36),container_number nvarchar(11),changed_at_utc timestamp,old_line_operator nvarchar(64),new_line_operator nvarchar(64),old_length_feet smallint,new_length_feet smallint,old_iso_code nvarchar(4),new_iso_code nvarchar(4))");
        }
        return url;
    }
}
