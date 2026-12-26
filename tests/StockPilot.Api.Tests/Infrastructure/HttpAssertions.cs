using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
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

    /// <summary>Asserts the stable code that names the problem and, when it is given, one of its figures.</summary>
    public static void ShouldHaveCode(this ProblemDetails problem, string code, string? parameter = null, object? value = null)
    {
        Assert.Equal(code, problem.Extensions["code"]?.ToString());
        if (parameter is not null)
        {
            var parameters = Assert.IsType<JsonElement>(problem.Extensions["params"]);
            Assert.Equal(value?.ToString(), parameters.GetProperty(parameter).ToString());
        }
    }

    /// <summary>Asserts the code of what is wrong with one field; it travels next to the message, under the same key.</summary>
    public static void ShouldHaveFieldCode(this ProblemDetails problem, string field, string code)
    {
        var codes = Assert.IsType<JsonElement>(problem.Extensions["errorCodes"]);
        Assert.Equal(code, codes.GetProperty(field)[0].GetProperty("code").GetString());
    }

    public static async Task<HttpValidationProblemDetails> ShouldBeValidationProblemAsync(this HttpResponseMessage response, string field)
    {
        var problem = await response.ShouldBeProblemAsync<HttpValidationProblemDetails>(HttpStatusCode.BadRequest);
        Assert.Contains(field, problem.Errors.Keys);
        return problem;
    }
}
