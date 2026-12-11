using System.Text.Json;
using System.Text.Json.Serialization;
using NumberQuest.Engine;

namespace NumberQuest.Api;

/// <summary>One game in progress. This is also what is saved in sessions.json.</summary>
public record StoredSession(
    string Id,
    string CreatedAt,
    int Sequence,
    Round Round,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? ReplacedBy = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? PlayerId = null);

public interface ISessionStore
{
    StoredSession? Get(string id);
    void Save(StoredSession session);
}

/// <summary>Keeps sessions in memory only.</summary>
public class MemorySessionStore : ISessionStore
{
    protected readonly Dictionary<string, StoredSession> Sessions = new();

    public StoredSession? Get(string id) => Sessions.GetValueOrDefault(id);

    public virtual void Save(StoredSession session)
    {
        Sessions[session.Id] = session;
    }
}

/// <summary>
/// Keeps sessions in memory and rewrites the whole JSON file after every save
/// (write a temp file, then rename it). The file has the same shape as the
/// one the Node server wrote, so a game can carry on across both.
/// </summary>
public class FileSessionStore : MemorySessionStore
{
    private readonly string _path;

    private record FileShape(int Version, List<StoredSession> Sessions);

    public FileSessionStore(string path)
    {
        _path = path;
        Load();
    }

    public override void Save(StoredSession session)
    {
        base.Save(session);
        Flush();
    }

    private void Load()
    {
        if (!File.Exists(_path)) return;
        FileShape? data = JsonSerializer.Deserialize<FileShape>(File.ReadAllText(_path), GameJson.Options);
        if (data == null || data.Version != 1 || data.Sessions == null)
        {
            throw new InvalidOperationException("Unrecognised session file format in " + _path);
        }
        foreach (StoredSession session in data.Sessions) Sessions[session.Id] = session;
    }

    private void Flush()
    {
        string? folder = Path.GetDirectoryName(Path.GetFullPath(_path));
        if (folder != null) Directory.CreateDirectory(folder);

        var data = new FileShape(1, Sessions.Values.ToList());
        string temp = _path + "." + Environment.ProcessId + ".tmp";
        File.WriteAllText(temp, JsonSerializer.Serialize(data, GameJson.Options));
        File.Move(temp, _path, overwrite: true);
    }
}
