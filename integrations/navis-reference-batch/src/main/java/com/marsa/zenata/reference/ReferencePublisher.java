package com.marsa.zenata.reference;

import java.sql.*;
import java.time.Instant;
import java.util.*;
import org.springframework.core.env.Environment;
import static com.marsa.zenata.reference.ReferenceData.*;

/** One transaction publishes the complete validated snapshot; absence never deletes a TC. */
public final class ReferencePublisher {
    @FunctionalInterface interface Connections { Connection open() throws SQLException; }
    private final Connections connections;
    private final boolean sqlServer;
    public ReferencePublisher(Environment env) {
        this(() -> SqlConnections.open(env),true);
    }
    // Package-private test seam: H2 runs the same publication DML without SQL Server's lock procedure.
    ReferencePublisher(Connections connections, boolean sqlServer) { this.connections=connections;this.sqlServer=sqlServer; }
    public Publication publish(Snapshot snapshot) {
        if(snapshot.containers().isEmpty()) throw fail("EMPTY_SNAPSHOT_REFUSED");
        String id=UUID.randomUUID().toString();
        try(Connection c=connections.open()) {
            if(sqlServer && (!c.getMetaData().getDatabaseProductName().equals("Microsoft SQL Server") || !"toszps".equalsIgnoreCase(c.getCatalog()))) throw fail("SQL_TARGET_INVALID");
            c.setTransactionIsolation(Connection.TRANSACTION_SERIALIZABLE);c.setAutoCommit(false);
            try {
                // JDBC implicit transactions begin on a real table read, not EXEC.
                try(Statement s=c.createStatement();ResultSet r=s.executeQuery("SELECT version FROM dbo.navis_reference_schema WHERE id=1")) {
                    if(!r.next() || r.getInt(1)!=1) throw fail("SQL_REFERENCE_SCHEMA_REQUIRED");
                }
                if(sqlServer) acquireImportLock(c);
                try(PreparedStatement s=c.prepareStatement("SELECT COUNT(*) FROM dbo.container_reference_imports WHERE fetched_at_utc > ?")) {
                    timestamp(s,1,snapshot.fetchedAt());try(ResultSet r=s.executeQuery()){r.next();if(r.getInt(1)>0)throw fail("OLDER_SNAPSHOT_REFUSED");}
                }
                String stage=sqlServer?"#navis_reference_stage":"navis_reference_stage";
                String collation=sqlServer?" COLLATE Latin1_General_100_BIN2":"";
                try(Statement s=c.createStatement()) {s.execute((sqlServer?"CREATE TABLE ":"CREATE LOCAL TEMPORARY TABLE ")+stage+" (container_number nvarchar(11)"+collation+" PRIMARY KEY,navis_key nvarchar(20)"+collation+" NOT NULL,line_operator nvarchar(64)"+collation+" NOT NULL,length_feet smallint NOT NULL,iso_code nvarchar(4)"+collation+" NOT NULL)");}
                try(PreparedStatement s=c.prepareStatement("INSERT INTO "+stage+" VALUES(?,?,?,?,?)")) {
                    int count=0;
                    for(Container row:snapshot.containers()) {
                        s.setString(1,row.number());s.setString(2,row.navisKey());s.setString(3,row.lineOperator());s.setInt(4,row.lengthFeet());s.setString(5,row.isoCode());s.addBatch();
                        if(++count%1000==0)s.executeBatch();
                    }
                    if(count%1000!=0)s.executeBatch();
                }
                String differs="(r.line_operator<>s.line_operator OR r.length_feet<>s.length_feet OR r.iso_code<>s.iso_code)";
                int existing;
                try(Statement s=c.createStatement();ResultSet r=s.executeQuery("SELECT COUNT(*) FROM dbo.container_reference r JOIN "+stage+" s ON r.container_number=s.container_number")){r.next();existing=r.getInt(1);}
                int changed;
                try(PreparedStatement s=c.prepareStatement("INSERT INTO dbo.container_reference_changes (import_id,container_number,changed_at_utc,old_line_operator,new_line_operator,old_length_feet,new_length_feet,old_iso_code,new_iso_code) SELECT ?,r.container_number,?,r.line_operator,s.line_operator,r.length_feet,s.length_feet,r.iso_code,s.iso_code FROM dbo.container_reference r JOIN "+stage+" s ON r.container_number=s.container_number WHERE "+differs)) {
                    s.setString(1,id);timestamp(s,2,snapshot.fetchedAt());changed=s.executeUpdate();
                }
                StringBuilder update=new StringBuilder("UPDATE dbo.container_reference SET ");
                for(String name:List.of("navis_key","line_operator","length_feet","iso_code")) update.append(name).append("=(SELECT s.").append(name).append(" FROM ").append(stage).append(" s WHERE s.container_number=dbo.container_reference.container_number),");
                update.append("last_seen_at_utc=?,last_import_id=? WHERE container_number IN(SELECT container_number FROM ").append(stage).append(')');
                try(PreparedStatement s=c.prepareStatement(update.toString())){timestamp(s,1,snapshot.fetchedAt());s.setString(2,id);s.executeUpdate();}
                int inserted;
                try(PreparedStatement s=c.prepareStatement("INSERT INTO dbo.container_reference (container_number,navis_key,line_operator,length_feet,iso_code,first_seen_at_utc,last_seen_at_utc,last_import_id) SELECT s.container_number,s.navis_key,s.line_operator,s.length_feet,s.iso_code,?,?,? FROM "+stage+" s WHERE NOT EXISTS(SELECT 1 FROM dbo.container_reference r WHERE r.container_number=s.container_number)")) {
                    timestamp(s,1,snapshot.fetchedAt());timestamp(s,2,snapshot.fetchedAt());s.setString(3,id);inserted=s.executeUpdate();
                }
                try(PreparedStatement s=c.prepareStatement("INSERT INTO dbo.container_reference_imports (id,fetched_at_utc,published_at_utc,source_filter,source_rows,unique_containers,inserted_count,observed_existing_count,changed_count) VALUES(?,?,?,'checkzps',?,?,?,?,?)")) {
                    s.setString(1,id);timestamp(s,2,snapshot.fetchedAt());timestamp(s,3,Instant.now());s.setInt(4,snapshot.sourceRows());s.setInt(5,snapshot.containers().size());s.setInt(6,inserted);s.setInt(7,existing);s.setInt(8,changed);s.executeUpdate();
                }
                c.commit();return new Publication(id,snapshot.sourceRows(),snapshot.containers().size(),inserted,existing,changed);
            } catch(Exception e) { c.rollback();if(e instanceof IllegalStateException state)throw state;throw e; }
        } catch(IllegalStateException e){throw e;}
        catch(SQLException e){throw fail("SQL_PUBLICATION_FAILED_"+e.getErrorCode());}
        catch(Exception e){throw fail("REFERENCE_PUBLICATION_FAILED");}
    }
    static void acquireImportLock(Connection c)throws SQLException {
        try(Statement s=c.createStatement();ResultSet r=s.executeQuery("IF @@TRANCOUNT=0 THROW 51201,'REFERENCE_TRANSACTION_REQUIRED',1; DECLARE @result int; EXEC @result=sys.sp_getapplock @Resource=N'zenata.navis.reference.sync',@LockMode='Exclusive',@LockOwner='Transaction',@LockTimeout=0; SELECT @result AS lock_result;")){
            if(!r.next())throw fail("REFERENCE_LOCK_RESULT_MISSING");
            int code=r.getInt(1);
            if(code<0)throw fail(switch(code){case -1 -> "IMPORT_BUSY";case -2 -> "REFERENCE_LOCK_CANCELED";case -3 -> "REFERENCE_LOCK_DEADLOCK";default -> "REFERENCE_LOCK_FAILED_"+code;});
        }
    }
    private static void timestamp(PreparedStatement s,int i,Instant value)throws SQLException {
        s.setTimestamp(i,Timestamp.from(value),Calendar.getInstance(TimeZone.getTimeZone("UTC")));
    }
}
