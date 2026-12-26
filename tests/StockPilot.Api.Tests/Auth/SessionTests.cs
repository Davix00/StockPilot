using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Tests.Infrastructure;
using StockPilot.Database;

namespace StockPilot.Api.Tests.Auth;

/// <summary>Login, logout, me, the session cookie, the rate limit and the demo accounts.</summary>
public sealed class SessionTests(AuthFixture fixture)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Login_opens_a_session_and_returns_the_user()
    {
        using var client = fixture.CreateAnonymousClient();

        var login = await LoginAsync(client, "buyer", DemoAccounts.Password);
        var body = await login.ShouldBeOkAsync<JsonElement>();
        Assert.Equal("""{"userName":"buyer","displayName":"Marcus Bell","role":"Buyer"}""", body.GetRawText());

        var me = await (await client.GetAsync("/api/auth/me", Ct)).ShouldBeOkAsync<JsonElement>();
        Assert.Equal(body.GetRawText(), me.GetRawText());
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/zones", Ct)).StatusCode);
    }

    [Fact]
    public async Task Login_ignores_the_case_of_the_user_name_but_not_of_the_password()
    {
        using var client = fixture.CreateAnonymousClient();

        var user = await (await LoginAsync(client, "BUYER", DemoAccounts.Password)).ShouldBeOkAsync<SessionUser>();

        Assert.Equal("buyer", user.UserName);
        await (await LoginAsync(client, "buyer", DemoAccounts.Password.ToUpperInvariant())).ShouldBeProblemAsync(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task Login_answers_the_same_for_an_unknown_user_a_wrong_password_and_a_disabled_user()
    {
        var disabled = await fixture.AddUserAsync(UserRole.Viewer);
        await DisableAsync(disabled);
        using var client = fixture.CreateAnonymousClient();

        var wrong = await FailAsync("viewer", "not-the-password");
        var unknown = await FailAsync("nobody", DemoAccounts.Password);
        var inactive = await FailAsync(disabled, DemoAccounts.Password);

        wrong.ShouldHaveCode("signInFailed");
        unknown.ShouldHaveCode("signInFailed");
        Assert.Equal((wrong.Title, wrong.Detail, wrong.Type), (unknown.Title, unknown.Detail, unknown.Type));
        Assert.Equal((wrong.Title, wrong.Detail, wrong.Type), (inactive.Title, inactive.Detail, inactive.Type));

        async Task<ProblemDetails> FailAsync(string userName, string password)
        {
            var response = await LoginAsync(client, userName, password);
            Assert.False(response.Headers.Contains("Set-Cookie"));
            return await response.ShouldBeProblemAsync(HttpStatusCode.Unauthorized);
        }
    }

    [Theory]
    [InlineData("""{"password":"x"}""", "UserName")]
    [InlineData("""{"userName":"viewer","password":""}""", "Password")]
    public async Task Login_without_a_user_name_or_password_is_a_validation_problem(string json, string field)
    {
        using var client = fixture.CreateAnonymousClient();

        var response = await client.PostAsync("/api/auth/login", new StringContent(json, System.Text.Encoding.UTF8, "application/json"), Ct);

        await response.ShouldBeValidationProblemAsync(field);
    }

    [Fact]
    public async Task Login_is_rate_limited()
    {
        await using var host = fixture.CreateHost((SignInSetup.LoginAttemptsKey, "3"));
        using var client = host.CreateClient();
        for (var i = 0; i < 3; i++)
        {
            await (await LoginAsync(client, "viewer", "wrong")).ShouldBeProblemAsync(HttpStatusCode.Unauthorized);
        }

        // Even the right password waits, and the rest of the API does not.
        var response = await LoginAsync(client, "viewer", DemoAccounts.Password);

        var problem = await response.ShouldBeProblemAsync(HttpStatusCode.TooManyRequests);
        var wait = response.Headers.RetryAfter!.Delta!.Value.TotalSeconds;
        Assert.InRange(wait, 1, 60);
        problem.ShouldHaveCode("tooManySignIns", "seconds", wait);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/auth/demo-accounts", Ct)).StatusCode);
    }

    [Fact]
    public async Task Logout_removes_the_session()
    {
        using var client = fixture.CreateAnonymousClient();
        await (await LoginAsync(client, "viewer", DemoAccounts.Password)).ShouldBeOkAsync<SessionUser>();

        var logout = await client.PostAsync("/api/auth/logout", content: null, Ct);

        Assert.Equal(HttpStatusCode.NoContent, logout.StatusCode);
        await (await client.GetAsync("/api/auth/me", Ct)).ShouldBeProblemAsync(HttpStatusCode.Unauthorized);
        await (await client.GetAsync("/api/zones", Ct)).ShouldBeProblemAsync(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task Disabling_a_user_ends_the_open_session()
    {
        var userName = await fixture.AddUserAsync(UserRole.Viewer);
        using var client = fixture.CreateAnonymousClient();
        await (await LoginAsync(client, userName, DemoAccounts.Password)).ShouldBeOkAsync<SessionUser>();
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/zones", Ct)).StatusCode);

        await DisableAsync(userName);

        await (await client.GetAsync("/api/zones", Ct)).ShouldBeProblemAsync(HttpStatusCode.Unauthorized);
        await (await client.GetAsync("/api/auth/me", Ct)).ShouldBeProblemAsync(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task A_role_change_applies_to_the_open_session()
    {
        var userName = await fixture.AddUserAsync(UserRole.Manager);
        using var client = fixture.CreateAnonymousClient();
        await (await LoginAsync(client, userName, DemoAccounts.Password)).ShouldBeOkAsync<SessionUser>();

        await fixture.ExecuteAsync(
            "UPDATE dbo.AppUser SET UserRoleId = @role WHERE UserName = @userName;", new { role = (byte)UserRole.Viewer, userName });

        Assert.Equal(UserRole.Viewer, (await (await client.GetAsync("/api/auth/me", Ct)).ShouldBeOkAsync<SessionUser>()).Role);
        await (await client.PostAsync("/api/purchase-orders/999999/approve", content: null, Ct)).ShouldBeProblemAsync(HttpStatusCode.Forbidden);
    }

    [Theory]
    [InlineData("Development", false)]
    [InlineData("Production", true)]
    public async Task The_session_cookie_is_http_only_strict_and_secure_outside_development(string environment, bool secure)
    {
        await using var host = fixture.Factory.WithWebHostBuilder(builder => builder
            .UseEnvironment(environment).UseSetting(GetDemoAccounts.EnabledKey, "true"));
        using var client = host.CreateClient();

        var response = await LoginAsync(client, "viewer", DemoAccounts.Password);

        var cookie = Assert.Single(response.Headers.GetValues("Set-Cookie")).ToLowerInvariant();
        Assert.Contains("; httponly", cookie);
        Assert.Contains("; samesite=strict", cookie);
        Assert.Equal(secure, cookie.Contains("; secure"));
    }

    [Fact]
    public async Task Demo_accounts_are_listed_with_a_password_that_works()
    {
        using var client = fixture.CreateAnonymousClient();

        var accounts = await (await client.GetAsync("/api/auth/demo-accounts", Ct)).ShouldBeOkAsync<List<DemoAccountItem>>();

        Assert.Equal(Enum.GetValues<UserRole>(), accounts.Select(account => account.Role));
        foreach (var account in accounts)
        {
            var user = await (await LoginAsync(client, account.UserName, account.Password)).ShouldBeOkAsync<SessionUser>();
            Assert.Equal(new SessionUser(account.UserName, account.DisplayName, account.Role), user);
        }
    }

    [Fact]
    public async Task Demo_accounts_are_empty_when_the_demo_is_off()
    {
        // Production has no setting of its own, so this also checks the default.
        await using var host = fixture.Factory.WithWebHostBuilder(builder => builder.UseEnvironment("Production"));
        using var client = host.CreateClient();

        Assert.Empty(await (await client.GetAsync("/api/auth/demo-accounts", Ct)).ShouldBeOkAsync<List<DemoAccountItem>>());
    }

    [Fact]
    public async Task Demo_users_cannot_sign_in_when_the_demo_is_off_and_other_users_can()
    {
        var realUser = await fixture.AddUserAsync(UserRole.Buyer);
        await using var host = fixture.CreateHost((GetDemoAccounts.EnabledKey, "false"));
        using var client = host.CreateClient();

        foreach (var account in DemoAccounts.All)
        {
            var refused = await LoginAsync(client, account.UserName, DemoAccounts.Password);
            var problem = await refused.ShouldBeProblemAsync(HttpStatusCode.Unauthorized);
            Assert.Equal("The user name or the password is not correct.", problem.Detail);
            Assert.False(refused.Headers.Contains("Set-Cookie"));
        }

        await (await LoginAsync(client, realUser, DemoAccounts.Password)).ShouldBeOkAsync<SessionUser>();
    }

    [Fact]
    public async Task Turning_the_demo_off_ends_the_open_sessions_of_demo_users_only()
    {
        var realUser = await fixture.AddUserAsync(UserRole.Viewer);
        await using var host = fixture.CreateHost((GetDemoAccounts.EnabledKey, "false"));

        // Sessions opened while the demo was on. The real user's shows that the second host accepts these cookies.
        Assert.Equal(HttpStatusCode.OK, await StatusWithSessionOfAsync(realUser));
        Assert.Equal(HttpStatusCode.Unauthorized, await StatusWithSessionOfAsync("viewer"));

        async Task<HttpStatusCode> StatusWithSessionOfAsync(string userName)
        {
            using var demoOn = fixture.CreateAnonymousClient();
            var login = await LoginAsync(demoOn, userName, DemoAccounts.Password);
            using var demoOff = host.CreateClient();
            demoOff.DefaultRequestHeaders.Add("Cookie", login.Headers.GetValues("Set-Cookie").Single().Split(';')[0]);
            return (await demoOff.GetAsync("/api/zones", Ct)).StatusCode;
        }
    }

    private Task DisableAsync(string userName) =>
        fixture.ExecuteAsync("UPDATE dbo.AppUser SET IsActive = 0 WHERE UserName = @userName;", new { userName });

    private static Task<HttpResponseMessage> LoginAsync(HttpClient client, string userName, string password) =>
        client.PostAsJsonAsync("/api/auth/login", new { userName, password }, Ct);
}
