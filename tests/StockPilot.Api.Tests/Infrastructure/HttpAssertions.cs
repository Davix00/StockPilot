using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

namespace StockPilot.Api.Tests.Infrastructure;

internal static class HttpAssertions
{
    public static async Task<T> ShouldBeOkAsync<T>(this HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<T>(TestContext.Current.CancellationToken);
        Assert.NotNull(body);
        return body;
    }

    /// <summary>Asserts an RFC 9457 problem details response and returns it.</summary>
    public static async Task<TProblem> ShouldBeProblemAsync<TProblem>(this HttpResponseMessage response, HttpStatusCode status)
        where TProblem : ProblemDetails
    {
        Assert.Equal(status, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);

        var problem = await response.Content.ReadFromJsonAsync<TProblem>(TestContext.Current.CancellationToken);
        Assert.NotNull(problem);
        Assert.Equal((int)status, problem.Status);
        Assert.False(string.IsNullOrEmpty(problem.Title));
        Assert.StartsWith("https://", problem.Type);
        Assert.True(problem.Extensions.ContainsKey("traceId"), "Problem details should carry a traceId.");
        return problem;
    }

    public static Task<ProblemDetails> ShouldBeProblemAsync(this HttpResponseMessage response, HttpStatusCode status) =>
        response.ShouldBeProblemAsync<ProblemDetails>(status);

    public static async Task<HttpValidationProblemDetails> ShouldBeValidationProblemAsync(this HttpResponseMessage response, string field)
    {
        var problem = await response.ShouldBeProblemAsync<HttpValidationProblemDetails>(HttpStatusCode.BadRequest);
        Assert.Contains(field, problem.Errors.Keys);
        return problem;
    }
}
