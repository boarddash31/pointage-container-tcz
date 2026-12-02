package com.marsa.zenata.reference;

import org.springframework.boot.context.properties.source.ConfigurationPropertyName;
import org.springframework.boot.context.properties.source.ConfigurationPropertySources;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.core.env.Environment;

/** Passwords are literal data: never expand Spring ${...} expressions inside them. */
public final class SecretValues {
    private SecretValues(){ }
    public static String get(Environment env,String name,String legacyVariable){
        for(var source:ConfigurationPropertySources.get(env)){
            var property=source.getConfigurationProperty(ConfigurationPropertyName.of(name));
            if(property!=null){
                String value=String.valueOf(property.getValue());
                if(!value.isEmpty())return value;
                break;
            }
        }
        Object fallback=env instanceof ConfigurableEnvironment configurable?configurable.getSystemEnvironment().get(legacyVariable):System.getenv(legacyVariable);
        return fallback==null?"":fallback.toString();
    }
    public static String origin(Environment env,String name,String legacyVariable){
        for(var source:ConfigurationPropertySources.get(env)){
            var property=source.getConfigurationProperty(ConfigurationPropertyName.of(name));
            if(property!=null){
                if(String.valueOf(property.getValue()).isEmpty())break;
                var origin=property.getOrigin();
                if(origin instanceof org.springframework.boot.origin.TextResourceOrigin text)return text.getResource().getDescription();
                return origin==null?"configuration explicite":origin.getClass().getSimpleName();
            }
        }
        return "variable "+legacyVariable+" si configuree";
    }
}
