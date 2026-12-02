using System.Security.Claims;
namespace Pointage.Api;
public static class ReferenceEndpoints {
    public static void Map(WebApplication app){
        var api=app.MapGroup("/api/reference").RequireAuthorization();
        api.MapGet("/",async(ClaimsPrincipal user,ActorResolver actors,PointageDb db,CancellationToken ct)=>
            Results.Content(await db.Json("api.reference_catalog",await actors.Resolve(user,ct),ct),"application/json"));
    }
}
