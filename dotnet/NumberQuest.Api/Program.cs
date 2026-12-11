using NumberQuest.Api;
using NumberQuest.Engine;

// Number Quest web server. Settings come from environment variables:
//   PORT, HOST        where to listen (default 127.0.0.1:3000)
//   NQ_DATA_FILE      session file, or "memory" (default data/sessions.json)
//   NQ_DB_FILE        SQLite file, or "memory" (default data/number-quest.db)
//   NQ_LOG_EVENTS=1   print every game event
//   NQ_QUIET=1        no request log lines
//   NQ_SUGGEST_TIMEOUT_MS   how long to wait for a suggestion (default 2000)
//   NQ_TEST_SECRET    fixed secret number, only when ASPNETCORE_ENVIRONMENT=Testing

WebApplicationBuilder builder = WebApplication.CreateBuilder(args);
IConfiguration config = builder.Configuration;

string host = config["HOST"] ?? "127.0.0.1";
string port = config["PORT"] ?? "3000";
builder.WebHost.UseUrls($"http://{host}:{port}");
builder.WebHost.ConfigureKestrel(options => options.AddServerHeader = false);
builder.Logging.ClearProviders(); // the handler writes its own short log lines

string root = FindProjectRoot(config["NQ_ROOT"]);
string DatabaseFile() => config["NQ_DB_FILE"] ?? Path.Combine(root, "data", "number-quest.db");
// How long to wait for a suggestion before using the fallback (default 2 seconds).
TimeSpan SuggestionTimeout() =>
    TimeSpan.FromMilliseconds(int.TryParse(config["NQ_SUGGEST_TIMEOUT_MS"], out int ms) && ms > 0 ? ms : 2000);
string DataFile() => config["NQ_DATA_FILE"] ?? Path.Combine(root, "data", "sessions.json");

// Services are created on first use, so tests can replace them.
builder.Services.AddSingleton<ISecretProvider>(_ => ChooseSecretProvider(config, builder.Environment));
builder.Services.AddSingleton<ISessionStore>(_ => DataFile() == "memory" ? new MemorySessionStore() : new FileSessionStore(DataFile()));
builder.Services.AddSingleton(_ => new EventLog(config["NQ_LOG_EVENTS"] == "1"));
builder.Services.AddSingleton(_ => Database.Open(DatabaseFile()));
builder.Services.AddSingleton<IHistoryStore>(sp => new HistoryStore(sp.GetRequiredService<Database>()));
builder.Services.AddSingleton<ISuggestionService, LocalSuggestionService>();
builder.Services.AddSingleton(sp => new SuggestionRunner(sp.GetRequiredService<ISuggestionService>(), SuggestionTimeout()));
builder.Services.AddSingleton<GameService>();
builder.Services.AddSingleton(_ => new StaticFiles(root));
builder.Services.AddSingleton(sp => new ApiHandler(
    sp.GetRequiredService<GameService>(), sp.GetService<IHistoryStore>(), sp.GetRequiredService<StaticFiles>(), sp.GetRequiredService<SuggestionRunner>(), config["NQ_QUIET"] == "1"));

WebApplication app = builder.Build();

// Create the services now, so a bad file shows up at startup and not on the first request.
app.Services.GetRequiredService<GameService>(); // also opens the database

// Every request goes to the one handler.
app.Run(app.Services.GetRequiredService<ApiHandler>().HandleAsync);

app.Lifetime.ApplicationStarted.Register(() =>
{
    Console.WriteLine($"Number Quest listening on http://{host}:{port}");
    Console.WriteLine("Sessions: " + (DataFile() == "memory" ? "in memory only" : DataFile()));
    Console.WriteLine("History database: " + (DatabaseFile() == "memory" ? "in memory only" : DatabaseFile()));
});

app.Run();

// A fixed secret makes browser tests repeatable. It is refused outside the
// Testing environment, so a stray variable cannot make a real game predictable.
static ISecretProvider ChooseSecretProvider(IConfiguration config, IWebHostEnvironment environment)
{
    string? fixedText = config["NQ_TEST_SECRET"];
    if (fixedText == null) return new RandomSecretProvider();

    if (!environment.IsEnvironment("Testing"))
    {
        throw new InvalidOperationException("NQ_TEST_SECRET is only allowed when ASPNETCORE_ENVIRONMENT=Testing.");
    }
    GameConfig game = Rules.DefaultConfig;
    if (!int.TryParse(fixedText, out int value) || value < game.Min || value > game.Max)
    {
        throw new InvalidOperationException($"NQ_TEST_SECRET must be an integer from {game.Min} to {game.Max}.");
    }
    Console.WriteLine("[startup] test mode: using a fixed secret provider");
    return new FixedSecretProvider(value);
}

// The project root holds public/ and data/. Look upwards from the program for it.
static string FindProjectRoot(string? configured)
{
    if (!string.IsNullOrEmpty(configured)) return Path.GetFullPath(configured);

    DirectoryInfo? folder = new DirectoryInfo(AppContext.BaseDirectory);
    while (folder != null)
    {
        if (File.Exists(Path.Combine(folder.FullName, "public", "index.html"))) return folder.FullName;
        folder = folder.Parent;
    }
    throw new InvalidOperationException("Could not find the project folder (the one with public/index.html). Set NQ_ROOT.");
}

// Lets the test project start the app in memory.
public partial class Program { }
