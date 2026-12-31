using StockPilot.Api.Infrastructure;
using StockPilot.Database.Integrity;

namespace StockPilot.Api.Features.Integrity;

public static class IntegritySetup
{
    public static IServiceCollection AddIntegrity(this IServiceCollection services)
    {
        services.AddSingleton(provider =>
        {
            var configuration = provider.GetRequiredService<IConfiguration>();
            var signingKey = configuration[IntegrityKeys.SigningKeySetting];
            // Only in development. Anywhere else a missing key is a decision of whoever installs it, and it has to be visible.
            return string.IsNullOrWhiteSpace(signingKey) && provider.GetRequiredService<IHostEnvironment>().IsDevelopment()
                ? IntegrityKeys.CreateTemporary()
                : IntegrityKeys.Load(signingKey, configuration.GetSection(IntegrityKeys.TrustedPublicKeysSetting).Get<string[]>());
        });
        services.AddSingleton<SealingWorker>();
        services.AddHostedService(provider => provider.GetRequiredService<SealingWorker>());
        services.AddSingleton<VerificationRunner>();
        return services;
    }

    /// <summary>After every request that may have changed something, asks for its records to be sealed.</summary>
    public static RouteGroupBuilder WithSealing(this RouteGroupBuilder group)
    {
        group.AddEndpointFilter(async (context, next) =>
        {
            var result = await next(context);
            if (!HttpMethods.IsGet(context.HttpContext.Request.Method))
            {
                context.HttpContext.RequestServices.GetRequiredService<SealingWorker>().Request();
            }

            return result;
        });
        return group;
    }
}

internal static class IntegrityProblems
{
    public static Microsoft.AspNetCore.Http.HttpResults.ProblemHttpResult Unavailable() => TypedResults.Problem(
        statusCode: StatusCodes.Status409Conflict,
        title: "Seals are not available",
        detail: "The API has no key to sign or verify with, so the history is not sealed. Set Integrity:SigningKey (see docs/integrity.md).",
        extensions: ProblemCodes.Extensions("sealsUnavailable"));

    public static Microsoft.AspNetCore.Http.HttpResults.ProblemHttpResult NothingSealed() => TypedResults.Problem(
        statusCode: StatusCodes.Status409Conflict,
        title: "Nothing is sealed yet",
        detail: "There are no blocks. New records are sealed a few seconds after they are written.",
        extensions: ProblemCodes.Extensions("nothingSealed"));
}
