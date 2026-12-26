using System.Globalization;
using System.Text.Json;
using Microsoft.Data.SqlClient;

namespace StockPilot.Database;

/// <summary>
/// Creates the connections of the API, the migrations and the seeder. In Azure Container Apps, a connection string
/// without credentials signs in with the managed identity of the container, so there is no password anywhere.
/// </summary>
/// <remarks>
/// SqlClient 7 moved its own Microsoft Entra support to another package. Asking the container's identity endpoint for
/// the token is one HTTP request (https://learn.microsoft.com/azure/container-apps/managed-identity), so the package
/// is not needed.
/// </remarks>
public static class DatabaseConnections
{
    /// <summary>The client id of the user-assigned identity to use, when the container has more than one or no system one.</summary>
    public const string ClientIdVariable = "AZURE_CLIENT_ID";

    private const string EndpointVariable = "IDENTITY_ENDPOINT";
    private const string HeaderVariable = "IDENTITY_HEADER";

    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(20) };

    // One delegate for every connection: SqlClient keeps a pool per delegate.
    private static readonly Func<SqlAuthenticationParameters, CancellationToken, Task<SqlAuthenticationToken>> TokenCallback = GetTokenAsync;

    public static SqlConnection Create(string connectionString)
    {
        var connection = new SqlConnection(connectionString);
        if (UsesManagedIdentity(connectionString))
        {
            connection.AccessTokenCallback = TokenCallback;
        }

        return connection;
    }

    private static bool UsesManagedIdentity(string connectionString)
    {
        if (string.IsNullOrEmpty(Environment.GetEnvironmentVariable(EndpointVariable)))
        {
            return false;
        }

        var builder = new SqlConnectionStringBuilder(connectionString);
        return !builder.IntegratedSecurity
            && string.IsNullOrEmpty(builder.UserID)
            && builder.Authentication == SqlAuthenticationMethod.NotSpecified;
    }

    private static Task<SqlAuthenticationToken> GetTokenAsync(SqlAuthenticationParameters parameters, CancellationToken cancellationToken) =>
        RequestTokenAsync(
            Environment.GetEnvironmentVariable(EndpointVariable)!,
            Environment.GetEnvironmentVariable(HeaderVariable),
            parameters.Resource,
            Environment.GetEnvironmentVariable(ClientIdVariable),
            cancellationToken);

    /// <summary>Asks the identity endpoint of a container for a token.</summary>
    public static async Task<SqlAuthenticationToken> RequestTokenAsync(
        string endpoint, string? header, string resource, string? clientId, CancellationToken cancellationToken)
    {
        var uri = $"{endpoint}?api-version=2019-08-01&resource={Uri.EscapeDataString(resource)}";
        if (!string.IsNullOrEmpty(clientId))
        {
            uri += $"&client_id={Uri.EscapeDataString(clientId)}";
        }

        using var request = new HttpRequestMessage(HttpMethod.Get, uri);
        request.Headers.Add("X-IDENTITY-HEADER", header);
        using var response = await Http.SendAsync(request, cancellationToken).ConfigureAwait(false);
        response.EnsureSuccessStatusCode();

        await using var body = await response.Content.ReadAsStreamAsync(cancellationToken).ConfigureAwait(false);
        using var token = await JsonDocument.ParseAsync(body, cancellationToken: cancellationToken).ConfigureAwait(false);

        // Seconds since 1970, written as text.
        var expiresOn = long.Parse(token.RootElement.GetProperty("expires_on").ToString(), CultureInfo.InvariantCulture);
        return new SqlAuthenticationToken(token.RootElement.GetProperty("access_token").GetString()!, DateTimeOffset.FromUnixTimeSeconds(expiresOn));
    }
}
