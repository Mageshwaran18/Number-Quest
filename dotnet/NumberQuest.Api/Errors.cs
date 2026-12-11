namespace NumberQuest.Api;

// Errors the API turns into a JSON answer with a status code.

/// <summary>A bad request. The status code and error code go straight to the browser.</summary>
public class ApiException : Exception
{
    public int Status { get; }
    public string Code { get; }

    public ApiException(int status, string code, string message) : base(message)
    {
        Status = status;
        Code = code;
    }
}

/// <summary>The player is missing or unknown (PLAYER_REQUIRED or PLAYER_NOT_FOUND).</summary>
public class PlayerException : Exception
{
    public string Code { get; }

    public PlayerException(string code, string message) : base(message)
    {
        Code = code;
    }
}

public class InvalidUsernameException : Exception
{
    public InvalidUsernameException(string message) : base(message) { }
}

/// <summary>Any problem talking to the SQLite database. Answered with 503.</summary>
public class DatabaseException : Exception
{
    public DatabaseException(string message, Exception? inner = null) : base(message, inner) { }
}
