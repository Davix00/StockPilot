namespace StockPilot.Api.Features.Dashboard;

/// <summary>The figures of the home page: stock, stockouts, suggestions, orders and recent sales in one request.</summary>
public static class DashboardEndpoints
{
    public static IEndpointRouteBuilder MapDashboardEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("").WithTags("Dashboard");

        GetDashboard.Map(group);

        return app;
    }
}
