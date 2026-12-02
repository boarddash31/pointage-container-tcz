using System.Text.Json;

namespace Pointage.Api;

public static class ReportSnapshotContract
{
    public static string Diagnostic(Exception error) => error.Message switch {
        "Report snapshot must be an object." => "snapshot_root_not_object",
        "SQL JSON must have one text column." => "sql_json_column_count",
        "SQL JSON must be an object or array." => "sql_json_root_invalid",
        "Incomplete or invalid SQL JSON response." => "sql_json_incomplete",
        "SQL JSON exceeds the report limit." => "sql_json_size_limit",
        _ when error.Message.StartsWith("Report snapshot array missing: ", StringComparison.Ordinal) &&
            new[] { "clients", "documents", "stock", "isoRules", "evpRules" }.Contains(error.Message[31..])
                => "snapshot_missing_" + error.Message[31..],
        _ => "report_source_check_failed"
    };
    public static void Validate(string json)
    {
        using var document = JsonDocument.Parse(json);
        if (document.RootElement.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException("Report snapshot must be an object.");
        foreach (var field in new[] { "clients", "documents", "stock", "isoRules", "evpRules" })
            if (!document.RootElement.TryGetProperty(field, out var value) || value.ValueKind != JsonValueKind.Array)
                throw new InvalidDataException("Report snapshot array missing: " + field);
    }
}
