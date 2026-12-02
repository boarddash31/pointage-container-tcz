package com.marsa.zenata.reference;

import javax.xml.XMLConstants;
import javax.xml.stream.*;
import java.io.InputStream;
import java.time.Instant;
import java.util.*;
import java.util.regex.Pattern;
import static com.marsa.zenata.reference.ReferenceData.*;

/** Parse by column name. Never reuse Freepool's positional length/line mapping. */
public final class NavisXml {
    private static final List<String> REQUIRED = List.of("Unit Nbr", "Line Op", "Type Length", "Type ISO");
    private static final Pattern NUMBER = Pattern.compile("[A-Z]{4}[0-9]{7}");
    public Snapshot parse(InputStream input, Instant fetchedAt, int maxRows) {
        try {
            XMLInputFactory f = XMLInputFactory.newFactory();
            f.setProperty(XMLInputFactory.SUPPORT_DTD, false);
            f.setProperty("javax.xml.stream.isSupportingExternalEntities", false);
            f.setXMLResolver((a,b,c,d) -> { throw new XMLStreamException("EXTERNAL_XML_FORBIDDEN"); });
            XMLStreamReader r = f.createXMLStreamReader(input);
            List<String> stack = new ArrayList<>(), columns = new ArrayList<>(), fields = null;
            Map<String, Container> containers = new LinkedHashMap<>();
            Set<String> keys = new HashSet<>();
            String key = null;
            int expected = -1, rows = 0, tables = 0;
            while (r.hasNext()) {
                int event = r.next();
                if (event == XMLStreamConstants.DTD || event == XMLStreamConstants.ENTITY_REFERENCE) throw fail("XML_DTD_FORBIDDEN");
                if (event == XMLStreamConstants.START_ELEMENT) {
                    String name = r.getLocalName();
                    String parent = stack.isEmpty() ? "" : stack.get(stack.size()-1);
                    if (stack.isEmpty() && !name.equals("query-response")) throw fail("XML_ROOT_INVALID");
                    if (name.equals("data-table")) {
                        if (!parent.equals("query-response") || ++tables != 1 || !"checkzps".equals(r.getAttributeValue(null,"filter"))) throw fail("XML_FILTER_INVALID");
                        expected = Integer.parseInt(r.getAttributeValue(null,"count"));
                        if (expected < 1 || expected > maxRows) throw fail("XML_COUNT_INVALID");
                    }
                    if (name.equals("column") && parent.equals("columns")) {
                        String column = r.getElementText().trim();
                        if (columns.contains(column)) throw fail("XML_DUPLICATE_COLUMN");
                        columns.add(column); continue;
                    }
                    if (name.equals("row")) {
                        if (!parent.equals("rows") || tables != 1 || !columns.containsAll(REQUIRED)) throw fail("XML_COLUMNS_INVALID");
                        key = r.getAttributeValue(null,"primary-key");
                        if (key == null || !key.matches("[0-9]{1,20}") || !keys.add(key)) throw fail("XML_UNIT_KEY_INVALID");
                        fields = new ArrayList<>();
                    }
                    if (name.equals("field") && parent.equals("row")) {
                        if (fields == null || fields.size() >= columns.size()) throw fail("XML_FIELD_COUNT_INVALID");
                        fields.add(r.getElementText().trim().toUpperCase(Locale.ROOT)); continue;
                    }
                    stack.add(name);
                    if (stack.size() > 8) throw fail("XML_DEPTH_INVALID");
                } else if (event == XMLStreamConstants.END_ELEMENT) {
                    String name = r.getLocalName();
                    if (name.equals("row")) {
                        if (++rows > maxRows || fields == null || fields.size() != columns.size()) throw fail("XML_FIELD_COUNT_INVALID");
                        String number = fields.get(columns.indexOf("Unit Nbr")), line = fields.get(columns.indexOf("Line Op")), iso = fields.get(columns.indexOf("Type ISO"));
                        String length = fields.get(columns.indexOf("Type Length")).replace('′','\'');
                        if (!NUMBER.matcher(number).matches() || !line.matches("[A-Z0-9_-]{1,64}") || !iso.matches("[A-Z0-9]{4}") || !length.matches("(20|40|45)\\s*('?|FT|FEET|PIEDS)")) throw fail("XML_CONTAINER_INVALID_AT_ROW_"+rows);
                        int feet = Integer.parseInt(length.substring(0,2));
                        int isoFeet = switch (iso.charAt(0)) { case '2' -> 20; case '4' -> 40; case 'L' -> 45; default -> feet; };
                        if (feet != isoFeet) throw fail("XML_LENGTH_ISO_CONFLICT_AT_ROW_"+rows);
                        Container c = new Container(number,key,line,feet,iso);
                        Container previous = containers.putIfAbsent(number,c);
                        // Different Navis unit visits with contradictory attributes cannot pick a winner silently.
                        if (previous != null && (!previous.lineOperator().equals(line) || previous.lengthFeet()!=feet || !previous.isoCode().equals(iso))) throw fail("XML_CONFLICTING_CONTAINER_AT_ROW_"+rows);
                        fields = null;
                    }
                    if (stack.isEmpty() || !stack.remove(stack.size()-1).equals(name)) throw fail("XML_STRUCTURE_INVALID");
                }
            }
            r.close();
            if (tables != 1 || rows != expected || containers.isEmpty() || !columns.containsAll(REQUIRED)) throw fail("XML_INCOMPLETE_RESPONSE");
            return new Snapshot(fetchedAt,rows,new ArrayList<>(containers.values()));
        } catch (IllegalStateException e) { throw e; }
        catch (Exception e) { throw fail("XML_INVALID_OR_TRUNCATED"); }
    }
}
