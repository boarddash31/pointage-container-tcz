using System.Data.Common;
using System.Text;
using System.Text.Json;

namespace Pointage.Api;

public static class SqlJsonResult
{
    public const string Contract = "sql-json-stream-v2";
    public const int MaxBytes = 32 * 1024 * 1024;
    public static async Task<string> Read(DbDataReader reader, CancellationToken ct)
    {
        var text = new StringBuilder();
        var buffer = new char[8192];
        if (reader.FieldCount != 1) throw new InvalidDataException("SQL JSON must have one text column.");
        while (await reader.ReadAsync(ct)) {
            if (await reader.IsDBNullAsync(0, ct)) continue;
            using var stream = reader.GetTextReader(0);
            int count;
            while ((count = await stream.ReadAsync(buffer.AsMemory(), ct)) != 0) {
                if (text.Length + count > MaxBytes) throw new InvalidDataException("SQL JSON exceeds the report limit.");
                text.Append(buffer, 0, count);
            }
        }
        var json = text.Length == 0 ? "[]" : text.ToString();
        if (Encoding.UTF8.GetByteCount(json) > MaxBytes) throw new InvalidDataException("SQL JSON exceeds the report limit.");
        try {
            using var document = JsonDocument.Parse(json);
            if (document.RootElement.ValueKind is not (JsonValueKind.Object or JsonValueKind.Array)) throw new InvalidDataException("SQL JSON must be an object or array.");
        }
        catch (JsonException error) { throw new InvalidDataException("Incomplete or invalid SQL JSON response.", error); }
        return json;
    }
}
