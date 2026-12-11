using System.Globalization;
using System.Text;

namespace NumberQuest.Engine;

public record UsernameResult(bool Ok, string Username, string Key, string Message);

/// <summary>
/// Username rules (the C# version of src/shared/username.ts).
/// A username is only a display name. "Alice", " Alice " and "alice" all reach
/// the same player, because the key is the cleaned-up name in lower case.
/// </summary>
public static class Username
{
    public const int MinLength = 2;
    public const int MaxLength = 20;

    public static UsernameResult Validate(object? raw)
    {
        if (raw is not string text) return Fail("Enter a name to play.");

        // Same Unicode form, no outer spaces, one space between words.
        string name = JsText.CollapseWhitespace(JsText.Trim(text.Normalize(NormalizationForm.FormC)));
        if (name == "") return Fail("Enter a name to play.");

        // Length counts whole characters, so an emoji is one character, not two.
        List<Rune> characters = name.EnumerateRunes().ToList();
        if (characters.Count < MinLength || characters.Count > MaxLength)
        {
            return Fail("Names must be " + MinLength + " to " + MaxLength + " characters long.");
        }

        if (!HasAllowedCharacters(characters))
        {
            return Fail("Use letters, numbers, spaces and - _ . ' only, starting and ending with a letter or number.");
        }

        return new UsernameResult(true, name, Key(name), "");
    }

    // Letters and numbers from any language, plus spaces and - _ . ' in the middle.
    // The name must start with a letter or number and end with a letter, number or accent mark.
    private static bool HasAllowedCharacters(List<Rune> characters)
    {
        for (int i = 0; i < characters.Count; i++)
        {
            Rune c = characters[i];
            bool isFirst = i == 0;
            bool isLast = i == characters.Count - 1;

            if (isFirst && !IsLetterOrNumber(c)) return false;
            if (isLast && !(IsLetterOrNumber(c) || IsMark(c))) return false;
            if (!isFirst && !isLast && !(IsLetterOrNumber(c) || IsMark(c) || c.Value == ' ' || c.Value == '_' || c.Value == '.' || c.Value == '\'' || c.Value == '-'))
            {
                return false;
            }
        }
        return true;
    }

    private static bool IsLetterOrNumber(Rune c)
    {
        UnicodeCategory category = Rune.GetUnicodeCategory(c);
        return Rune.IsLetter(c) || category == UnicodeCategory.DecimalDigitNumber
            || category == UnicodeCategory.LetterNumber || category == UnicodeCategory.OtherNumber;
    }

    private static bool IsMark(Rune c)
    {
        UnicodeCategory category = Rune.GetUnicodeCategory(c);
        return category == UnicodeCategory.NonSpacingMark || category == UnicodeCategory.SpacingCombiningMark
            || category == UnicodeCategory.EnclosingMark;
    }

    /// <summary>
    /// The value stored in the database to decide whether two names are the same player.
    /// It must match what the TypeScript version stored, so it lower-cases the way JavaScript does.
    /// </summary>
    public static string Key(string username)
    {
        List<Rune> characters = username.Normalize(NormalizationForm.FormC).EnumerateRunes().ToList();
        var key = new StringBuilder();

        for (int i = 0; i < characters.Count; i++)
        {
            Rune c = characters[i];
            if (c.Value == 0x0130)
            {
                // Dotted capital I becomes "i" plus a combining dot in JavaScript.
                key.Append("i\u0307");
            }
            else if (c.Value == 0x03A3)
            {
                // Greek capital sigma is a final sigma at the end of a word and a normal sigma elsewhere.
                bool afterLetter = i > 0 && Rune.IsLetter(characters[i - 1]);
                bool beforeLetter = i < characters.Count - 1 && Rune.IsLetter(characters[i + 1]);
                key.Append(afterLetter && !beforeLetter ? '\u03C2' : '\u03C3');
            }
            else
            {
                key.Append(Rune.ToLowerInvariant(c).ToString());
            }
        }
        return key.ToString();
    }

    private static UsernameResult Fail(string message)
    {
        return new UsernameResult(false, "", "", message);
    }
}
