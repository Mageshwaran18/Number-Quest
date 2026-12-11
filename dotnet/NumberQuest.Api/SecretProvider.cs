using System.Security.Cryptography;

namespace NumberQuest.Api;

/// <summary>Picks the secret number. Tests swap in a fixed one.</summary>
public interface ISecretProvider
{
    /// <summary>Returns a whole number from min to max, both included.</summary>
    int Next(int min, int max);
}

public class RandomSecretProvider : ISecretProvider
{
    public int Next(int min, int max) => RandomNumberGenerator.GetInt32(min, max + 1);
}

public class FixedSecretProvider : ISecretProvider
{
    private readonly int _secret;

    public FixedSecretProvider(int secret)
    {
        _secret = secret;
    }

    public int Next(int min, int max) => _secret;
}
