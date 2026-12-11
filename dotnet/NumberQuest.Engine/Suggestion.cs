namespace NumberQuest.Engine;

/// <summary>
/// Ideas for the next guess. This works only from what the player can already see
/// (the range that is left and the earlier guesses), so it never needs the secret.
/// It is separate from the three maths hints and does not change the game.
/// </summary>
public static class Suggestion
{
    /// <summary>
    /// The unguessed number closest to the middle of the range that is left
    /// (the lower one when two are equally close). Returns null if nothing is left.
    /// </summary>
    public static int? Middle(PublicView view)
    {
        List<int> candidates = Candidates(view);
        if (candidates.Count == 0) return null;

        double middle = (view.Interval.Low + view.Interval.High) / 2.0;
        return candidates.OrderBy(n => Math.Abs(n - middle)).ThenBy(n => n).First();
    }

    /// <summary>A plain backup: the lowest number that is still possible and not guessed yet.</summary>
    public static int? Lowest(PublicView view)
    {
        List<int> candidates = Candidates(view);
        return candidates.Count == 0 ? null : candidates.Min();
    }

    /// <summary>True when the number is a sensible next guess for this view of the game.</summary>
    public static bool IsValid(PublicView view, int value)
    {
        return view.Status == GameStatus.Playing
            && value >= view.Min && value <= view.Max
            && value >= view.Interval.Low && value <= view.Interval.High
            && !view.Guesses.Any(g => g.Value == value);
    }

    private static List<int> Candidates(PublicView view)
    {
        if (view.Status != GameStatus.Playing) return new List<int>();

        var guessed = new HashSet<int>(view.Guesses.Select(g => g.Value));
        int low = Math.Max(view.Interval.Low, view.Min);
        int high = Math.Min(view.Interval.High, view.Max);
        var result = new List<int>();
        for (int n = low; n <= high; n++)
        {
            if (!guessed.Contains(n)) result.Add(n);
        }
        return result;
    }
}
