using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Authentication;
using System.Threading.RateLimiting;
using Microsoft.Data.SqlClient;
using Pointage.Api;
using Microsoft.AspNetCore.HttpOverrides;
using System.Net;

var builder = WebApplication.CreateBuilder(args);
// This console runtime writes stdout/stderr to logs/backend-*.log via its launcher.
// Do not depend on the Windows Event Log service or event-source permissions.
builder.Logging.ClearProviders();
builder.Logging.AddConsole();
builder.Configuration.AddJsonFile("appsettings.Local.json",optional:true,reloadOnChange:false).AddEnvironmentVariables();
var internalHttp=builder.Configuration.GetValue<bool>("Hosting:AllowHttp");
var allowUnverifiedSqlCertificate=false;
if(builder.Configuration["DeploymentSecretFile"] is string secretFile){
    var secret=DeploymentSecrets.Load(Path.GetFullPath(secretFile));
    allowUnverifiedSqlCertificate=secret.AllowUnverifiedSqlCertificate;
    builder.Configuration["ConnectionStrings:Pointage"]=secret.ConnectionString;
    builder.Configuration["Integrations:Key"]=secret.IntegrationKey;
    builder.Configuration["Integrations:ActorId"]=secret.ActorId;
}
var origins = builder.Configuration.GetSection("Cors:Origins").Get<string[]>() ?? [];
if (builder.Configuration.GetValue<int>("Accounts:SessionHours") is < 1 or > 12)
    throw new InvalidOperationException("Configure Accounts:SessionHours between 1 and 12.");
if (origins.Length == 0 || origins.Any(o => !Uri.TryCreate(o, UriKind.Absolute, out var u) || (u.Scheme != "https" && !(internalHttp&&u.Scheme=="http")) || u.AbsolutePath != "/" || u.UserInfo.Length!=0 || u.Query.Length!=0 || u.Fragment.Length!=0))
    throw new InvalidOperationException("Configure explicit HTTPS Cors:Origins.");
var connectionString = builder.Configuration.GetConnectionString("Pointage");
if (string.IsNullOrWhiteSpace(connectionString))
    throw new InvalidOperationException("Configure ConnectionStrings:Pointage through a protected environment variable.");
var sql = new SqlConnectionStringBuilder(connectionString);
if (!SqlTransportPolicy.Allows(sql,allowUnverifiedSqlCertificate))
    throw new InvalidOperationException("SQL encryption is required. Unverified certificates require the explicit protected deployment option for the internal SQL endpoint.");
if(sql.TrustServerCertificate)Console.Error.WriteLine("SQL : connexion chiffree, verification de l'identite du serveur desactivee par l'option de deploiement.");

builder.WebHost.ConfigureKestrel(o => o.Limits.MaxRequestBodySize = 65536);
builder.Services.ConfigureHttpJsonOptions(o => {
    o.SerializerOptions.PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower;
    o.SerializerOptions.PropertyNameCaseInsensitive = false;
    o.SerializerOptions.UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow;
});
builder.Services.AddAuthentication(ApplicationSessionHandler.SchemeName)
    .AddScheme<AuthenticationSchemeOptions, ApplicationSessionHandler>(ApplicationSessionHandler.SchemeName, _ => { });
builder.Services.AddAuthorization();
builder.Services.AddRateLimiter(options => {
    options.RejectionStatusCode = 429;
    options.AddPolicy("login", context => RateLimitPartition.GetFixedWindowLimiter(
        context.Connection.RemoteIpAddress?.ToString() ?? "unknown", _ => new FixedWindowRateLimiterOptions {
            PermitLimit = 10, Window = TimeSpan.FromMinutes(1), QueueLimit = 0, AutoReplenishment = true
        }));
});
builder.Services.AddCors(o => o.AddDefaultPolicy(p => p.WithOrigins(origins).AllowAnyMethod().AllowAnyHeader()));
builder.Services.AddSingleton(new PointageDb(connectionString));
builder.Services.AddScoped<ActorResolver>();
builder.Services.AddSingleton<AccountStore>();
builder.Services.AddHostedService<NodeRuntimeService>();
builder.Services.Configure<ForwardedHeadersOptions>(o=>{
    o.ForwardedHeaders=ForwardedHeaders.XForwardedFor;
    o.KnownIPNetworks.Clear();o.KnownProxies.Clear();o.KnownProxies.Add(IPAddress.Loopback);o.KnownProxies.Add(IPAddress.IPv6Loopback);o.ForwardLimit=1;
});
var app = builder.Build();
app.UseExceptionHandler(errors => errors.Run(async context => {
    var error = context.Features.Get<Microsoft.AspNetCore.Diagnostics.IExceptionHandlerFeature>()?.Error;
    var (status, code) = error switch {
        PasswordChangeRequiredException => (403, "password_change_required"),
        UnauthorizedAccessException => (403, "access_denied"),
        BadHttpRequestException => (400, "invalid_request"),
        InvalidDataException => (503, "invalid_data_response"),
        SqlException e when e.Number == 51003 => (403, "access_denied"),
        SqlException e when e.Number == 51002 => (404, "not_found"),
        SqlException e when e.Number is 51009 or 2601 or 2627 or 1205 => (409, "conflict_refresh_required"),
        SqlException e when e.Number==51210 => (409,"navis_reference_unavailable"),
        SqlException e when e.Number==51211 => (409,"navis_container_missing"),
        SqlException e when e.Number==51212 => (409,"navis_operator_unknown"),
        SqlException e when e.Number==51213 => (409,"navis_operator_mismatch"),
        SqlException e when e.Number==51214 => (409,"navis_length_mismatch"),
        SqlException e when e.Number==51215 => (409,"navis_iso_mismatch"),
        SqlException e when e.Number==51220 => (409,"order_multiple_operators"),
        SqlException e when e.Number==51221 => (409,"iso_not_allowed"),
        SqlException e when e.Number==51222 => (409,"order_deadline_invalid"),
        SqlException e when e.Number==51223 => (409,"order_expired"),
        SqlException e when e.Number==51230 => (409,"order_quantity_exhausted"),
        SqlException e when e.Number==51231 => (409,"order_item_unavailable"),
        SqlException e when e.Number==51232 => (409,"container_already_received"),
        SqlException e when e.Number==51233 => (409,"delivery_on_hold"),
        SqlException e when e.Number==51234 => (409,"container_not_in_stock"),
        SqlException e when e.Number==51235 => (409,"stock_iso_mismatch"),
        SqlException e when e.Number==51236 => (409,"visit_closed"),
        SqlException e when e.Number==51237 => (409,"twin_size_mismatch"),
        SqlException e when e.Number==51238 => (409,"stock_operator_mismatch"),
        SqlException e when e.Number==51241 => (409,"order_direction_mismatch"),
        SqlException e when e.Number==51242 => (409,"twin_order_mismatch"),
        SqlException e when e.Number==51243 => (409,"booking_not_found"),
        SqlException e when e.Number==51244 => (409,"order_inactive"),
        SqlException e when e.Number==51245 => (409,"ero_expired"),
        SqlException e when e.Number==51246 => (409,"edo_expired"),
        SqlException e when e.Number==51247 => (409,"order_deadline_before_creation"),
        SqlException e when e.Number==51248 => (409,"container_operation_active"),
        SqlException e when e.Number==51249 => (409,"used_order_identity"),
        SqlException e when e.Number==51250 => (409,"container_already_departed"),
        SqlException e when e.Number==51251 => (409,"quantity_below_allocated"),
        SqlException e when e.Number==51252 => (403,"deadline_edit_disabled"),
        SqlException e when e.Number==51260 => (400,"invalid_reference"),
        SqlException e when e.Number==51261 => (409,"reference_exists"),
        SqlException e when e.Number==51300 => (409,"account_delete_self"),
        SqlException e when e.Number==51301 => (409,"account_delete_last_admin"),
        SqlException e when e.Number==51302 => (409,"account_deleted"),
        SqlException e when e.Number is 51004 or 547 or 515 or 245 or 8169 => (400, "invalid_operation"),
        SqlException => (503, "database_unavailable"),
        _ => (500, "unexpected_error")
    };
    context.Response.StatusCode = status;
    var detail=error is SqlException {Number:51233} held?held.Message:null;
    await context.Response.WriteAsJsonAsync(new { error = code, detail, trace_id = context.TraceIdentifier });
}));
app.UseForwardedHeaders();
if(!internalHttp)app.UseHttpsRedirection();
app.Use(async(context,next)=>{context.Response.Headers.CacheControl="no-store";await next(context);});
app.UseRouting();
app.UseCors();
app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();
app.MapGet("/health/live", () => Results.Ok(new { service = "pointage-api", prepared_schema_version = 6, report_json_contract = SqlJsonResult.Contract, backend_logging = "console-file" }));
app.MapGet("/health/ready",async Task<IResult>(PointageDb db,CancellationToken ct)=>{
    var result=await db.Scalar("api.readiness",ct);
    return Results.Content(result as string??"{}","application/json");
});
AccountEndpoints.Map(app);
OrderEndpoints.Map(app);
ReferenceEndpoints.Map(app);
GateEndpoints.Map(app);
ApplicationEndpoints.Map(app);
NativeSmtpEndpoints.Map(app);
app.Run();

public partial class Program { }
