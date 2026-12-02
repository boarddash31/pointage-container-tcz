package com.marsa.zenata.reference;

import java.io.*;
import java.net.URI;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.Base64;
import java.util.List;
import java.nio.ByteBuffer;
import java.util.concurrent.*;
import java.util.concurrent.Flow;
import org.springframework.core.env.Environment;
import static com.marsa.zenata.reference.ReferenceData.*;

public final class NavisClient {
    private final Environment env;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(15)).followRedirects(HttpClient.Redirect.NEVER).build();
    public NavisClient(Environment env) { this.env=env; }
    public Snapshot fetch() {
        String user=env.getProperty("reference.navis.username","uquery"), password=SecretValues.get(env,"reference.navis.password","NAVIS_PASSWORD");
        if (user.isBlank() || password.isBlank() || user.contains(":") || user.contains("\n") || password.contains("\n")) throw fail("NAVIS_CREDENTIALS_REQUIRED");
        URI uri=URI.create(env.getRequiredProperty("reference.navis.url"));
        if (!java.util.Set.of("http","https").contains(uri.getScheme()) || uri.getUserInfo()!=null || uri.getFragment()!=null) throw fail("NAVIS_URL_INVALID");
        Instant fetched=Instant.now();
        String basic=Base64.getEncoder().encodeToString((user+":"+password).getBytes(StandardCharsets.UTF_8));
        HttpRequest request=HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(60)).header("Accept","application/xml, text/xml").header("Authorization","Basic "+basic).GET().build();
        CompletableFuture<HttpResponse<byte[]>> pending=null;
        try {
                int limit=env.getProperty("reference.navis.max-bytes",Integer.class,67108864);
                if(limit<1 || limit>67108864)throw fail("NAVIS_SIZE_LIMIT_INVALID");
                pending=http.sendAsync(request,info->new LimitedBody(limit));
                HttpResponse<byte[]> response=pending.get(65,TimeUnit.SECONDS);
                if (response.statusCode()!=200) throw fail("NAVIS_HTTP_"+response.statusCode());
                return new NavisXml().parse(new ByteArrayInputStream(response.body()),fetched,env.getProperty("reference.navis.max-rows",Integer.class,200000));
        } catch (IllegalStateException e) { throw e; }
        catch (InterruptedException e) { Thread.currentThread().interrupt(); throw fail("NAVIS_INTERRUPTED"); }
        catch (Exception e) { throw fail("NAVIS_CONNECTION_FAILED"); }
        finally {if(pending!=null && !pending.isDone())pending.cancel(true);}
    }
    private static final class LimitedBody implements HttpResponse.BodySubscriber<byte[]> {
        private final CompletableFuture<byte[]> body=new CompletableFuture<>();
        private final ByteArrayOutputStream bytes=new ByteArrayOutputStream();
        private final int limit;private Flow.Subscription subscription;
        LimitedBody(int limit){this.limit=limit;}
        public CompletionStage<byte[]> getBody(){return body;}
        public void onSubscribe(Flow.Subscription s){subscription=s;s.request(1);}
        public void onNext(List<ByteBuffer> items){
            for(ByteBuffer b:items){if(b.remaining()>limit-bytes.size()){subscription.cancel();body.completeExceptionally(fail("NAVIS_RESPONSE_TOO_LARGE"));return;}byte[] part=new byte[b.remaining()];b.get(part);bytes.writeBytes(part);}
            subscription.request(1);
        }
        public void onError(Throwable e){body.completeExceptionally(e);}
        public void onComplete(){body.complete(bytes.toByteArray());}
    }
}
