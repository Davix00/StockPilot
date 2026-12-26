using Microsoft.AspNetCore.Http.HttpResults;

namespace StockPilot.Api.Infrastructure;

/// <summary>
/// Problem responses explain themselves in English; the <c>code</c> extension names the problem with a value that never
/// changes, and <c>params</c> holds the figures of the sentence, so a client can write it in another language.
/// </summary>
public static class ProblemCodes
{
    /// <summary>The <c>code</c> extension and, when the sentence has figures, <c>params</c>.</summary>
    public static Dictionary<string, object?> Extensions(string code, object? parameters = null)
    {
        var extensions = new Dictionary<string, object?> { ["code"] = code };
        if (parameters is not null)
        {
            extensions["params"] = parameters;
        }

        return extensions;
    }
}

/// <summary>
/// What is wrong with each field of a request: the <c>errors</c> of a validation problem and, next to them under the
/// same keys, <c>errorCodes</c> with the stable code of each message.
/// </summary>
public sealed class FieldErrors
{
    private readonly Dictionary<string, string[]> _messages = [];
    private readonly Dictionary<string, object[]> _codes = [];

    public int Count => _messages.Count;

    public IDictionary<string, string[]> Messages => _messages;

    public IDictionary<string, object[]> Codes => _codes;

    public static ValidationProblem Single(string field, string message, string code) =>
        new FieldErrors().Add(field, message, code).ToProblem();

    public FieldErrors Add(string field, string message, string code, object? parameters = null)
    {
        _messages[field] = [message];
        _codes[field] = [ProblemCodes.Extensions(code, parameters)];
        return this;
    }

    public ValidationProblem ToProblem() =>
        TypedResults.ValidationProblem(_messages, extensions: new Dictionary<string, object?> { ["errorCodes"] = _codes });
}
