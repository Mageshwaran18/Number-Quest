using System.Text;

namespace NumberQuest.Api;

/// <summary>
/// Serves the browser files: index.html and styles.css from public/, and the
/// compiled scripts from dist/client and dist/shared (made by "npm run build").
/// Only a few file types are served, and paths cannot escape those folders.
/// </summary>
public class StaticFiles
{
    private static readonly Dictionary<string, string> ContentTypes = new()
    {
        [".html"] = "text/html; charset=utf-8",
        [".css"] = "text/css; charset=utf-8",
        [".js"] = "text/javascript; charset=utf-8",
        [".map"] = "application/json; charset=utf-8",
        [".svg"] = "image/svg+xml",
    };

    private readonly string _publicDir;
    private readonly string _distDir;

    public StaticFiles(string root)
    {
        _publicDir = Path.GetFullPath(Path.Combine(root, "public"));
        _distDir = Path.GetFullPath(Path.Combine(root, "dist"));
    }

    public async Task Serve(string path, HttpContext context)
    {
        string? file = FindFile(path);
        string? type = null;
        if (file != null) ContentTypes.TryGetValue(Path.GetExtension(file), out type);

        if (file == null || type == null || !File.Exists(file))
        {
            await NotFound(context);
            return;
        }

        byte[] content;
        try
        {
            content = await File.ReadAllBytesAsync(file);
        }
        catch (IOException)
        {
            await NotFound(context);
            return;
        }

        context.Response.StatusCode = 200;
        context.Response.ContentType = type;
        context.Response.Headers["Cache-Control"] = "no-cache";
        await context.Response.Body.WriteAsync(content);
    }

    private string? FindFile(string path)
    {
        if (path == "/" || path == "/index.html") return Path.Combine(_publicDir, "index.html");
        if (path == "/styles.css") return Path.Combine(_publicDir, "styles.css");
        if (!path.StartsWith("/js/client/") && !path.StartsWith("/js/shared/")) return null;

        if (HasBadPercentEncoding(path)) return null;
        string relative = Uri.UnescapeDataString(path.Substring("/js".Length));

        string file = Path.GetFullPath(Path.Combine(_distDir, "." + relative));

        // Path traversal guard: the file must stay inside dist/client or dist/shared.
        string[] allowed =
        {
            Path.Combine(_distDir, "client") + Path.DirectorySeparatorChar,
            Path.Combine(_distDir, "shared") + Path.DirectorySeparatorChar,
        };
        return allowed.Any(folder => file.StartsWith(folder, StringComparison.Ordinal)) ? file : null;
    }

    private static bool HasBadPercentEncoding(string path)
    {
        for (int i = 0; i < path.Length; i++)
        {
            if (path[i] != '%') continue;
            if (i + 2 >= path.Length) return true;
            if (!Uri.IsHexDigit(path[i + 1]) || !Uri.IsHexDigit(path[i + 2])) return true;
        }
        return false;
    }

    private static async Task NotFound(HttpContext context)
    {
        context.Response.StatusCode = 404;
        context.Response.ContentType = "text/plain; charset=utf-8";
        await context.Response.Body.WriteAsync(Encoding.UTF8.GetBytes("Not found"));
    }
}
