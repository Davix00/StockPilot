using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Authorization;

namespace StockPilot.Api.Features.Auth;

/// <summary>Mirrors dbo.UserRole. Never renumber.</summary>
[JsonConverter(typeof(JsonStringEnumConverter<UserRole>))]
public enum UserRole : byte
{
    Viewer = 1,
    Buyer = 2,
    Warehouse = 3,
    Manager = 4,
}

/// <summary>
/// What each role may do beyond reading. An endpoint that changes data names its policy with
/// <see cref="RequirePolicy"/>; the others only need a session.
/// </summary>
public static class AccessPolicies
{
    /// <summary>Recalculate ABC and targets, suggest, create and edit purchase orders.</summary>
    public const string Purchasing = nameof(Purchasing);

    /// <summary>Movements, stockout days, transfers and receiving purchase orders.</summary>
    public const string Warehousing = nameof(Warehousing);

    /// <summary>Draft the transfer a store's targets suggest and cancel drafts: buyers plan them, the warehouse carries them out.</summary>
    public const string TransferRequests = nameof(TransferRequests);

    /// <summary>Approve and cancel purchase orders.</summary>
    public const string Approval = nameof(Approval);

    /// <summary>Seal and verify the history.</summary>
    public const string Audit = nameof(Audit);

    public static void AddAccessPolicies(this AuthorizationBuilder builder) => builder
        .AddPolicy(Purchasing, policy => policy.RequireRole(nameof(UserRole.Buyer), nameof(UserRole.Manager)))
        .AddPolicy(Warehousing, policy => policy.RequireRole(nameof(UserRole.Warehouse), nameof(UserRole.Manager)))
        .AddPolicy(TransferRequests, policy => policy.RequireRole(nameof(UserRole.Buyer), nameof(UserRole.Warehouse), nameof(UserRole.Manager)))
        .AddPolicy(Approval, policy => policy.RequireRole(nameof(UserRole.Manager)))
        .AddPolicy(Audit, policy => policy.RequireRole(nameof(UserRole.Manager)));

    public static RouteHandlerBuilder RequirePolicy(this RouteHandlerBuilder endpoint, string policy) =>
        endpoint.RequireAuthorization(policy).ProducesProblem(StatusCodes.Status403Forbidden);
}
