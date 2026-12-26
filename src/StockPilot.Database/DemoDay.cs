namespace StockPilot.Database;

/// <summary>The days of the public demo, whose data goes back to its start on the first visit of each one.</summary>
public static class DemoDay
{
    /// <summary>06:00 UTC: midnight in central Mexico, and the night before in the rest of the Americas.</summary>
    public const int StartHourUtc = 6;

    public static DateOnly At(DateTimeOffset time) => DateOnly.FromDateTime(time.UtcDateTime.AddHours(-StartHourUtc));

    public static DateTimeOffset StartOf(DateOnly day) => new(day.ToDateTime(new TimeOnly(StartHourUtc, 0)), TimeSpan.Zero);
}
