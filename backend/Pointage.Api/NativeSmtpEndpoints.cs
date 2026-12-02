using System.Net;
using System.Net.Mail;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Http.Features;

namespace Pointage.Api;

public sealed record ReportSmtpConfig(string Host, int Port, string From, string Security, string Username, string Password);
public sealed record ReportMailInput(ReportSmtpConfig Config, string[] Recipients, string Name, string Id,
    string ScheduledAt, string WindowFrom, string WindowTo, string AttachmentBase64);

// Fixed-relay SMTP using the installed .NET runtime. No downloaded driver, shell or custom SMTP protocol.
public static class NativeSmtpEndpoints
{
    private const int MaxAttachment = 20 * 1024 * 1024;
    private static readonly SemaphoreSlim Sending = new(1, 1);
    public static bool Address(string? value) => value is { Length: > 0 and <= 254 }
        && !value.Any(char.IsControl) && MailAddress.TryCreate(value, out var parsed) && parsed.Address == value;
    public static string? Validate(ReportMailInput? input)
    {
        if (input is null || input.Config is null) return "invalid_mail";
        var c = input.Config;
        if (c.Host is not { Length: > 0 and <= 253 }
            || !Regex.IsMatch(c.Host, @"\A[a-zA-Z0-9.:-]+\z", RegexOptions.CultureInvariant)
            || c.Port is < 1 or > 65535 || !Address(c.From)
            || c.Username is null || c.Username.Length > 254 || c.Username.Any(char.IsControl)
            || c.Password is null || c.Password.Length > 1000) return "invalid_smtp";
        if (c.Security == "tls") return "smtp_implicit_tls_unsupported";
        if (c.Security is not ("starttls" or "relay")) return "invalid_smtp";
        if (c.Security == "relay" && (c.Username.Length != 0 || c.Password.Length != 0)) return "smtp_auth_requires_tls";
        if (c.Username.Length != 0 && c.Password.Length == 0) return "smtp_password_required";
        if (input.Recipients is not { Length: >= 1 and <= 50 } || input.Recipients.Any(r => !Address(r))
            || input.Recipients.Distinct(StringComparer.OrdinalIgnoreCase).Count() != input.Recipients.Length) return "invalid_recipients";
        if (input.Name is not { Length: >= 1 and <= 150 } || input.Name.Any(char.IsControl)
            || !Guid.TryParse(input.Id, out _) || !DateTimeOffset.TryParse(input.ScheduledAt, out _)
            || !DateTimeOffset.TryParse(input.WindowFrom, out _) || !DateTimeOffset.TryParse(input.WindowTo, out _)
            || input.AttachmentBase64 is null || input.AttachmentBase64.Length > (MaxAttachment + 2L) / 3 * 4) return "invalid_mail";
        return null;
    }
    public static SmtpClient Client(ReportSmtpConfig config) => new(config.Host, config.Port) {
        DeliveryMethod = SmtpDeliveryMethod.Network, EnableSsl = config.Security == "starttls",
        UseDefaultCredentials = false,
        Credentials = config.Username.Length == 0 ? null : new NetworkCredential(config.Username, config.Password),
        Timeout = 45000
    };
    public static MailMessage Message(ReportMailInput input, byte[] attachment)
    {
        var message = new MailMessage { From = new MailAddress(input.Config.From), Subject = "Zenata · " + input.Name,
            SubjectEncoding = Encoding.UTF8, BodyEncoding = Encoding.UTF8,
            Body = $"Rapport Gestion des flux — Zenata Port Sec\n\nPériode UTC : {input.WindowFrom} inclus à {input.WindowTo} exclu.\nLes heures locales et les détails par client figurent dans le classeur Excel joint.\n\nEntrées/sorties : mouvements de conteneurs. Stock : présence au parc en fin de période."
        };
        foreach (var recipient in input.Recipients) message.Bcc.Add(new MailAddress(recipient));
        message.Headers.Add("Message-ID", $"<zenata-{Guid.Parse(input.Id):D}@{new MailAddress(input.Config.From).Host}>");
        message.Attachments.Add(new Attachment(new MemoryStream(attachment, writable: false),
            $"Zenata-{DateTimeOffset.Parse(input.ScheduledAt):yyyy-MM-dd}.xlsx",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"));
        return message;
    }
    private static IResult Error(string code, bool uncertain, int status = 422) =>
        Results.Json(new { error = code, delivery_uncertain = uncertain }, statusCode: status);
    public static void Map(WebApplication app)
    {
        app.MapPost("/internal/mail/send", async Task<IResult>(HttpContext context, IConfiguration config, PointageDb db) => {
            var ct = context.RequestAborted;
            var expected = config["Integrations:Key"];
            var supplied = context.Request.Headers["X-Pointage-Integration-Key"].ToString();
            if (context.Connection.RemoteIpAddress is not { } remote || !IPAddress.IsLoopback(remote)
                || expected is not { Length: >= 43 and <= 256 } || supplied.Length > 256
                || !CryptographicOperations.FixedTimeEquals(SHA256.HashData(Encoding.UTF8.GetBytes(expected)), SHA256.HashData(Encoding.UTF8.GetBytes(supplied)))
                || !Guid.TryParse(config["Integrations:ActorId"], out var actor)) return Error("access_denied", false, 403);
            using (var user = JsonDocument.Parse(await db.Json("api.user_context", actor, ct))) {
                var root = user.RootElement;
                if (!root.TryGetProperty("active", out var active) || active.ValueKind != JsonValueKind.True
                    || !root.TryGetProperty("roles", out var roles) || roles.ValueKind != JsonValueKind.Array
                    || !roles.EnumerateArray().Any(r => r.TryGetProperty("role", out var role) && role.GetString() == "admin")) return Error("admin_required", false, 403);
            }
            var limit = context.Features.Get<IHttpMaxRequestBodySizeFeature>();
            if (limit is { IsReadOnly: false }) limit.MaxRequestBodySize = 29 * 1024 * 1024;
            ReportMailInput? input;
            try { input = await context.Request.ReadFromJsonAsync<ReportMailInput>(ct); }
            catch (JsonException) { return Error("invalid_mail", false); }
            if (Validate(input) is { } invalid) return Error(invalid, false);
            var mail = input!;
            byte[] bytes;
            try { bytes = Convert.FromBase64String(mail.AttachmentBase64); }
            catch (FormatException) { return Error("invalid_mail", false); }
            if (bytes.Length is < 4 or > MaxAttachment || bytes[0] != 'P' || bytes[1] != 'K' || bytes[2] != 3 || bytes[3] != 4) return Error("invalid_mail", false);
            if (!await Sending.WaitAsync(0, ct)) return Error("smtp_busy", false, 429);
            try {
                using var client = Client(mail.Config);
                using var message = Message(mail, bytes);
                using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
                deadline.CancelAfter(TimeSpan.FromSeconds(45));
                try { await client.SendMailAsync(message, deadline.Token); return Results.Ok(new { accepted = mail.Recipients.Length, rejected = 0 }); }
                catch (SmtpFailedRecipientsException e) {
                    var rejected = e.InnerExceptions.Select(r => r.FailedRecipient).Distinct(StringComparer.OrdinalIgnoreCase).Count();
                    return Results.Ok(new { accepted = mail.Recipients.Length - rejected, rejected });
                }
                catch (SmtpFailedRecipientException) { return Results.Ok(new { accepted = mail.Recipients.Length - 1, rejected = 1 }); }
                catch (SmtpException e) { return Error("smtp_send_failed", (int)e.StatusCode is < 400 or > 599, 503); }
                catch (OperationCanceledException) { return Error("smtp_delivery_unknown", true, 503); }
            }
            finally { Sending.Release(); }
        });
    }
}
