package com.marsa.zenata.reference;

import java.time.Instant;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.locks.ReentrantLock;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.batch.core.job.Job;
import org.springframework.batch.core.job.builder.JobBuilder;
import org.springframework.batch.core.job.parameters.JobParametersBuilder;
import org.springframework.batch.core.launch.support.TaskExecutorJobOperator;
import org.springframework.batch.core.configuration.support.MapJobRegistry;
import org.springframework.batch.core.repository.support.ResourcelessJobRepository;
import org.springframework.batch.core.step.builder.StepBuilder;
import org.springframework.batch.infrastructure.repeat.RepeatStatus;
import org.springframework.batch.infrastructure.support.transaction.ResourcelessTransactionManager;
import static com.marsa.zenata.reference.ReferenceData.*;

public final class BatchService {
    private static final Logger log=LoggerFactory.getLogger(BatchService.class);
    private final ReentrantLock lock=new ReentrantLock();
    private final NavisClient source;
    private final ReferencePublisher target;
    private volatile Map<String,Object> status=Map.of("state","NEVER_RUN");
    public BatchService(NavisClient source,ReferencePublisher target){this.source=source;this.target=target;}
    public Map<String,Object> status(){return status;}
    public Publication run() {
        if(!lock.tryLock())throw fail("IMPORT_BUSY");
        Instant started=Instant.now();
        status=Map.of("state","RUNNING","startedAt",started.toString());
        AtomicReference<Publication> publication=new AtomicReference<>();
        AtomicReference<String> failure=new AtomicReference<>("BATCH_FAILED");
        try {
            // Fresh resourceless metadata per full-snapshot execution; the SQL import ledger is durable.
            var repository=new ResourcelessJobRepository();
            var step=new StepBuilder("checkzpsReferenceStep",repository).tasklet((contribution,context)->{
                try {publication.set(target.publish(source.fetch()));return RepeatStatus.FINISHED;}
                catch(IllegalStateException e){failure.set(e.getMessage());throw e;}
            },new ResourcelessTransactionManager()).build();
            Job job=new JobBuilder("checkzpsReferenceJob",repository).start(step).build();
            var registry=new MapJobRegistry();registry.register(job);
            var launcher=new TaskExecutorJobOperator();launcher.setJobRepository(repository);launcher.setJobRegistry(registry);launcher.afterPropertiesSet();
            var execution=launcher.run(job,new JobParametersBuilder().addString("runId",java.util.UUID.randomUUID().toString()).toJobParameters());
            if(publication.get()==null || !execution.getExitStatus().getExitCode().equals("COMPLETED"))throw fail(failure.get());
            Publication result=publication.get();
            status=Map.of("state","COMPLETED","startedAt",started.toString(),"finishedAt",Instant.now().toString(),"result",result);
            log.info("REFERENCE_IMPORT_OK id={} rows={} unique={} inserted={} existing={} changed={}",result.id(),result.sourceRows(),result.uniqueContainers(),result.inserted(),result.observedExisting(),result.changed());
            return result;
        } catch(Exception e) {
            String code=e instanceof IllegalStateException?e.getMessage():"BATCH_FAILED";
            status=Map.of("state","FAILED","startedAt",started.toString(),"finishedAt",Instant.now().toString(),"error",code);
            log.warn("REFERENCE_IMPORT_FAILED code={}",code);throw fail(code);
        } finally {lock.unlock();}
    }
}
