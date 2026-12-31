using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Database.Integrity;

namespace StockPilot.Api.Features.Integrity;

public static class GetPublicKeys
{
    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/public-keys", HandleAsync)
           .WithName("GetIntegrityPublicKeys")
           .WithSummary("List the public keys of the seals")
           .WithDescription(
               "The keys whose signatures are believed: the current one first, then the earlier ones. `publicKey` is a SubjectPublicKeyInfo in " +
               "base64, so anyone can check a signature without this API. Empty when there is no key.");

    public static Ok<IReadOnlyList<IntegrityPublicKey>> HandleAsync(IntegrityKeys keys) => TypedResults.Ok(keys.PublicKeys);
}
