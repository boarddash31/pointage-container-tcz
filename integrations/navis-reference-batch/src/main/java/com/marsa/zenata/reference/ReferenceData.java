package com.marsa.zenata.reference;

import java.time.Instant;
import java.util.List;

public final class ReferenceData {
    private ReferenceData() { }
    public record Container(String number, String navisKey, String lineOperator, int lengthFeet, String isoCode) { }
    public record Snapshot(Instant fetchedAt, int sourceRows, List<Container> containers) {
        public Snapshot { containers = List.copyOf(containers); }
    }
    public record Publication(String id, int sourceRows, int uniqueContainers, int inserted, int observedExisting, int changed) { }
    public static IllegalStateException fail(String code) { return new IllegalStateException(code); }
}
