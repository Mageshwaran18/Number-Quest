using NumberQuest.Engine;

namespace NumberQuest.Api;

/// <summary>
/// Gives an idea for the next guess. It only sees the public view of the game
/// (never the secret). The default one runs inside this server; tests replace it
/// with ones that fail, are slow or give bad answers.
/// </summary>
public interface ISuggestionService
{
    Task<int> SuggestAsync(PublicView view, CancellationToken cancellation);
}

public class LocalSuggestionService : ISuggestionService
{
    public Task<int> SuggestAsync(PublicView view, CancellationToken cancellation)
    {
        int? value = Suggestion.Middle(view);
        if (value == null) throw new InvalidOperationException("No number is left to suggest.");
        return Task.FromResult(value.Value);
    }
}

public record SuggestionResult(int Value, string Source);

/// <summary>
/// Asks the service for a number, checks the answer, and uses a simple fallback
/// if the service fails, takes too long or gives a number that makes no sense.
/// </summary>
public class SuggestionRunner
{
    private readonly ISuggestionService _service;
    private readonly TimeSpan _timeout;

    public SuggestionRunner(ISuggestionService service, TimeSpan timeout)
    {
        _service = service;
        _timeout = timeout;
    }

    /// <summary>Returns null only when the round is over (nothing to suggest).</summary>
    public async Task<SuggestionResult?> Suggest(PublicView view)
    {
        if (view.Status != GameStatus.Playing) return null;

        try
        {
            using var cancel = new CancellationTokenSource(_timeout);
            int value = await _service.SuggestAsync(view, cancel.Token).WaitAsync(_timeout);
            if (Suggestion.IsValid(view, value)) return new SuggestionResult(value, "service");
        }
        catch (Exception)
        {
            // Failed or timed out: use the fallback below.
        }

        int? fallback = Suggestion.Lowest(view);
        return fallback == null ? null : new SuggestionResult(fallback.Value, "fallback");
    }
}
