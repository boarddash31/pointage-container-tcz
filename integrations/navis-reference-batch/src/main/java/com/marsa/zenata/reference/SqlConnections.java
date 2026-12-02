package com.marsa.zenata.reference;

import java.sql.*;
import java.nio.file.Path;
import java.util.Properties;
import java.util.regex.Pattern;
import org.springframework.core.env.Environment;
import static com.marsa.zenata.reference.ReferenceData.*;

/** Same connection settings for the read-only diagnostic and actual publication. */
public final class SqlConnections {
    private SqlConnections(){ }
    public static Connection open(Environment env)throws SQLException {
        String password=SecretValues.get(env,"reference.sql.password","ZENATA_SQL_PASSWORD");
        if(password.isBlank())throw fail("SQL_PASSWORD_REQUIRED");
        Properties p=new Properties();p.setProperty("user",env.getProperty("reference.sql.username","toszps"));p.setProperty("password",password);
        return DriverManager.getConnection(env.getRequiredProperty("reference.sql.url"),p);
    }
    public static void check(Environment env){
        String url=env.getRequiredProperty("reference.sql.url");
        var endpoint=Pattern.compile("^jdbc:sqlserver://([A-Za-z0-9_.\\\\:-]+)",Pattern.CASE_INSENSITIVE).matcher(url);
        var database=Pattern.compile("(?:^|;)databaseName=([A-Za-z0-9_-]+)(?:;|$)",Pattern.CASE_INSENSITIVE).matcher(url);
        String user=env.getProperty("reference.sql.username","toszps");
        System.out.println("Fichier local : "+Path.of("config/local.properties").toAbsolutePath());
        System.out.println("Cible SQL : "+(endpoint.find()?endpoint.group(1):"format personnalise")+" / base "+(database.find()?database.group(1):"non precisee"));
        // Login identifiers are public configuration; never print URL properties or any secret.
        String cleanUser=user.replaceAll("[\\r\\n\\x00-\\x1f]","");
        System.out.println("Utilisateur SQL : "+cleanUser.substring(0,Math.min(cleanUser.length(),128)));
        System.out.println("Origine du mot de passe : "+SecretValues.origin(env,"reference.sql.password","ZENATA_SQL_PASSWORD"));
        System.out.println("Lecture seule : aucune alimentation, aucune requete Navis.");
        try(Connection c=open(env);Statement s=c.createStatement()){
            if(!c.getMetaData().getDatabaseProductName().equals("Microsoft SQL Server") || !"toszps".equalsIgnoreCase(c.getCatalog()))throw fail("SQL_TARGET_INVALID");
            try(ResultSet r=s.executeQuery("SELECT DB_NAME(),CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')),ORIGINAL_LOGIN()")){
                if(!r.next())throw fail("SQL_CHECK_EMPTY");
                System.out.println("SQL_CONNECTION_OK base="+r.getString(1)+" serveur="+r.getString(2)+" login="+r.getString(3));
            }
        }catch(SQLException e){
            System.err.println("SQL_CONNECTION_FAILED code="+e.getErrorCode()+" SQLState="+e.getSQLState());
            if(e.getErrorCode()==18456)System.err.println("Authentification refusee. Verifier cible/login et le journal SQL Server pour le motif et l'etat18456 ; aucun mot de passe affiche.");
            throw fail("SQL_CONNECTION_FAILED_"+e.getErrorCode());
        }
    }
}
