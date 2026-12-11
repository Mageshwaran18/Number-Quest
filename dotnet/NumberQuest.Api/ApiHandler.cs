using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Http.Features;
using NumberQuest.Engine;

namespace NumberQuest.Api;

/// <summary>
/// Handles every HTTP request. The routes, status codes and messages are the
/// same as the Node server's, so the browser code works with either backend.
/// The routes are matched by hand (not with ASP.NET routing) to keep them
/// exactly the same, including which paths count as "not found".
/// </summary>
public class ApiHandler
{
    private const int MaxBodyBytes = 1024;

    private static readonly Regex UuidPattern = new(@"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z", RegexOptions.IgnoreCase);
    private static readonly Regex GamePattern = new(@"^/api/games/([^/]+)(?:/(guesses|hints|restart|events|suggestion))?\z");
    private static readonly Regex PlayerPattern = new(@"^/api/players/([^/]+)(/history)?\z");

    private const string SecurityPolicy =
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'";

    private readonly GameService _service;
    private readonly IHistoryStore? _history;
    private readonly StaticFiles _files;
    private readonly SuggestionRunner _suggestions;
    private readonly bool _quiet;

    public ApiHandler(GameService service, IHistoryStore? history, StaticFiles files, SuggestionRunner suggestions, bool quiet)
    {
        _service = service;
        _history = history;
        _files = files;
        _suggestions = suggestions;
        _quiet = quiet;
    }

    public async Task HandleAsync(HttpContext context)
    {
        DateTime started = DateTime.UtcNow;
        string method = context.Request.Method;
        string path = RawPath(context);

        context.Response.Headers["X-Content-Type-Options"] = "nosniff";
        context.Response.Headers["Referrer-Policy"] = "no-referrer";
        context.Response.Headers["Content-Security-Policy"] = SecurityPolicy;

        try
        {
            await Route(method, path, context);
        }
        catch (ApiException error)
        {
            await SendJson(context, error.Status, new Envelope(false, null, null, error.Message, error.Code));
        }
        catch (PlayerException error)
        {
            int status = error.Code == "PLAYER_NOT_FOUND" ? 404 : 400;
            await SendJson(context, status, new Envelope(false, null, null, error.Message, error.Code));
        }
        catch (InvalidUsernameException error)
        {
            await SendJson(context, 400, new Envelope(false, null, null, error.Message, "INVALID_USERNAME"));
        }
        catch (DatabaseException error)
        {
            // The reason goes to the log; the player gets a plain message.
            string cause = error.InnerException != null ? " (" + error.InnerException.Message + ")" : "";
            Log($"[database] {method} {path}: {error.Message}{cause}");
            await SendJson(context, 503, new Envelope(false, null, null,
                "Game history could not be saved or loaded right now. Nothing was lost; please try again.",
                "DATABASE_UNAVAILABLE"));
        }
        catch (Exception error)
        {
            Log($"[error] {method} {path}: {error.Message}");
            if (!context.Response.HasStarted)
            {
                await SendJson(context, 500, new Envelope(false, null, null, "Something went wrong on the server.", "INTERNAL_ERROR"));
            }
        }
        finally
        {
            Log($"{method} {path} {context.Response.StatusCode} {(int)(DateTime.UtcNow - started).TotalMilliseconds}ms");
        }
    }

    private async Task Route(string method, string path, HttpContext context)
    {
        if (path == "/healthz")
        {
            RequireMethod(method, "GET");
            await SendJson(context, 200, new { status = "ok" });
            return;
        }

        if (path == "/api/game-config")
        {
            RequireMethod(method, "GET");
            await SendJson(context, 200, _service.Config);
            return;
        }

        if (path == "/api/games")
        {
            RequireMethod(method, "POST");
            // The body is optional, so a plain POST /api/games still works.
            string? playerId = null;
            if (!string.IsNullOrEmpty(context.Request.ContentType))
            {
                JsonElement body = await ReadJsonBody(context.Request);
                if (body.TryGetProperty("playerId", out JsonElement id))
                {
                    if (id.ValueKind != JsonValueKind.String || !UuidPattern.IsMatch(id.GetString()!))
                    {
                        throw new ApiException(400, "MALFORMED_REQUEST", "playerId must be a player ID string.");
                    }
                    playerId = id.GetString();
                }
            }
            await SendResult(context, _service.Start(playerId), 201);
            return;
        }

        if (path == "/api/players" || path.StartsWith("/api/players/"))
        {
            await RoutePlayers(method, path, context);
            return;
        }

        Match match = GamePattern.Match(path);
        if (match.Success)
        {
            await RouteGame(method, match.Groups[1].Value, match.Groups[2].Success ? match.Groups[2].Value : null, context);
            return;
        }

        if (path.StartsWith("/api/"))
        {
            throw new ApiException(404, "NOT_FOUND", "No such API endpoint.");
        }

        RequireMethod(method, "GET", "HEAD");
        await _files.Serve(path, context);
    }

    private async Task RouteGame(string method, string id, string? sub, HttpContext context)
    {
        if (!UuidPattern.IsMatch(id))
        {
            throw new ApiException(400, "MALFORMED_REQUEST", "Session ID is not valid.");
        }

        if (sub == null)
        {
            RequireMethod(method, "GET");
            PublicView view = _service.View(id) ?? throw SessionNotFound();
            await SendJson(context, 200, new Envelope(true, id, view, ""));
            return;
        }

        if (sub == "events")
        {
            RequireMethod(method, "GET");
            if (_service.View(id) == null) throw SessionNotFound();
            await SendJson(context, 200, new { runId = id, events = _service.Events(id) });
            return;
        }

        if (sub == "suggestion")
        {
            // Only reads the game. It never uses an attempt or changes the state.
            RequireMethod(method, "GET");
            PublicView view = _service.View(id) ?? throw SessionNotFound();
            SuggestionResult? suggestion = await _suggestions.Suggest(view);
            if (suggestion == null)
            {
                await SendJson(context, 409, new Envelope(false, id, view, "This round is over, so there is nothing to suggest.", "GAME_OVER"));
                return;
            }
            await SendJson(context, 200, new SuggestionEnvelope(true, id, view, "", suggestion));
            return;
        }

        RequireMethod(method, "POST");

        if (sub == "restart")
        {
            ActionResult result = _service.Restart(id) ?? throw SessionNotFound();
            await SendResult(context, result, 201);
            return;
        }

        JsonElement body = await ReadJsonBody(context.Request);
        if (sub == "guesses")
        {
            if (!body.TryGetProperty("guess", out JsonElement guess))
            {
                throw new ApiException(400, "MALFORMED_REQUEST", "Request body must include \"guess\".");
            }
            ActionResult result = _service.Guess(id, RawInput.FromJson(guess)) ?? throw SessionNotFound();
            await SendResult(context, result, 200);
            return;
        }

        if (!body.TryGetProperty("type", out JsonElement type))
        {
            throw new ApiException(400, "MALFORMED_REQUEST", "Request body must include \"type\".");
        }
        ActionResult hint = _service.Hint(id, RawInput.FromJson(type)) ?? throw SessionNotFound();
        await SendResult(context, hint, 200);
    }

    private async Task RoutePlayers(string method, string path, HttpContext context)
    {
        if (_history == null) throw new ApiException(404, "NOT_FOUND", "No such API endpoint.");

        if (path == "/api/players")
        {
            // GET ?username=... looks a player up without creating one ("View my history").
            if (method == "GET")
            {
                string username = context.Request.Query["username"].FirstOrDefault() ?? "";
                Player? found = _history.FindPlayerByUsername(username);
                if (found == null)
                {
                    throw new ApiException(404, "PLAYER_NOT_FOUND", "No games have been played under that name yet.");
                }
                await SendJson(context, 200, new { player = found });
                return;
            }

            // POST { username } finds or creates the player before a game starts.
            RequireMethod(method, "POST");
            JsonElement body = await ReadJsonBody(context.Request);
            if (!body.TryGetProperty("username", out JsonElement name))
            {
                throw new ApiException(400, "MALFORMED_REQUEST", "Request body must include \"username\".");
            }
            (Player player, bool created) = _history.FindOrCreatePlayer(RawInput.FromJson(name));
            await SendJson(context, created ? 201 : 200, new { player, returning = !created });
            return;
        }

        Match match = PlayerPattern.Match(path);
        if (!match.Success) throw new ApiException(404, "NOT_FOUND", "No such API endpoint.");

        string playerId = match.Groups[1].Value;
        if (!UuidPattern.IsMatch(playerId)) throw new ApiException(400, "MALFORMED_REQUEST", "Player ID is not valid.");
        RequireMethod(method, "GET");

        if (match.Groups[2].Success)
        {
            PlayerHistory history = _history.GetHistory(playerId)
                ?? throw new ApiException(404, "PLAYER_NOT_FOUND", "That player could not be found.");
            await SendJson(context, 200, history);
            return;
        }

        Player player2 = _history.GetPlayer(playerId)
            ?? throw new ApiException(404, "PLAYER_NOT_FOUND", "That player could not be found.");
        await SendJson(context, 200, new { player = player2 });
    }

    // ---------------------------------------------------------------------
    // Helpers
    // ---------------------------------------------------------------------

    private static ApiException SessionNotFound() =>
        new(404, "SESSION_NOT_FOUND", "That game session does not exist. Start a new game.");

    private static void RequireMethod(string method, params string[] allowed)
    {
        if (!allowed.Contains(method))
        {
            throw new ApiException(405, "MALFORMED_REQUEST", $"Method {method} is not allowed here.");
        }
    }

    /// <summary>400 for a validation problem (bad input); 409 for a clash with the game state.</summary>
    private static int StatusForRejection(string code) => code switch
    {
        Codes.EmptyGuess or Codes.NotANumber or Codes.NotInteger or Codes.OutOfRange or Codes.UnknownHint => 400,
        _ => 409,
    };

    /// <summary>Sends a game action answer. Rejected actions use the status for their code.</summary>
    public static Task SendResult(HttpContext context, ActionResult result, int successStatus)
    {
        int status = result.Accepted ? successStatus : StatusForRejection(result.Code!);
        return SendJson(context, status, new Envelope(result.Accepted, result.SessionId, result.View, result.Message, result.Code));
    }

    public static async Task SendJson(HttpContext context, int status, object body)
    {
        context.Response.StatusCode = status;
        context.Response.ContentType = "application/json; charset=utf-8";
        context.Response.Headers["Cache-Control"] = "no-store";
        await context.Response.Body.WriteAsync(JsonSerializer.SerializeToUtf8Bytes(body, body.GetType(), GameJson.Options));
    }

    private static async Task<JsonElement> ReadJsonBody(HttpRequest request)
    {
        string type = request.ContentType ?? "";
        if (!type.StartsWith("application/json", StringComparison.OrdinalIgnoreCase))
        {
            throw new ApiException(400, "MALFORMED_REQUEST", "Content-Type must be application/json.");
        }

        using var buffer = new MemoryStream();
        byte[] chunk = new byte[512];
        int read;
        while ((read = await request.Body.ReadAsync(chunk)) > 0)
        {
            if (buffer.Length + read > MaxBodyBytes)
            {
                throw new ApiException(400, "MALFORMED_REQUEST", "Request body is too large.");
            }
            buffer.Write(chunk, 0, read);
        }

        JsonElement parsed;
        try
        {
            byte[] bytes = buffer.ToArray();
            // A byte order mark in front of the JSON is not valid JSON.
            if (bytes.Length >= 3 && bytes[0] == 0xEF && bytes[1] == 0xBB && bytes[2] == 0xBF) throw new JsonException();
            using JsonDocument document = JsonDocument.Parse(bytes, new JsonDocumentOptions { MaxDepth = 2000 });
            parsed = document.RootElement.Clone();
        }
        catch (Exception error) when (error is JsonException || error is ArgumentException || error is InvalidOperationException)
        {
            throw new ApiException(400, "MALFORMED_REQUEST", "Request body is not valid JSON.");
        }

        if (parsed.ValueKind != JsonValueKind.Object)
        {
            throw new ApiException(400, "MALFORMED_REQUEST", "Request body must be a JSON object.");
        }
        return parsed;
    }

    /// <summary>The path as the client sent it (still percent-encoded), without the query string.</summary>
    private static string RawPath(HttpContext context)
    {
        string? target = context.Features.Get<IHttpRequestFeature>()?.RawTarget;
        if (string.IsNullOrEmpty(target)) target = context.Request.Path.ToUriComponent();
        int question = target.IndexOf('?');
        return question >= 0 ? target.Substring(0, question) : target;
    }

    private void Log(string line)
    {
        if (!_quiet) Console.WriteLine(line);
    }
}
