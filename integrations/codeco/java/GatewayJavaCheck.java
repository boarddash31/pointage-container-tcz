public final class GatewayJavaCheck {
    public static void main(String[] args)throws Exception{
        if(Runtime.version().feature()<17)throw new IllegalStateException("Java17 required");
        Class.forName("java.net.http.HttpClient",false,GatewayJavaCheck.class.getClassLoader());
        Class.forName("javax.xml.parsers.DocumentBuilderFactory",false,GatewayJavaCheck.class.getClassLoader());
        System.out.println("Java "+Runtime.version().feature()+" - HTTP/XML disponibles.");
    }
}
