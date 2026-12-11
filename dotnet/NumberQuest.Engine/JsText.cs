using System.Text;

namespace NumberQuest.Engine;

/// <summary>
/// Trimming that behaves exactly like JavaScript's trim().
/// .NET and JavaScript disagree about a few whitespace characters (for example
/// U+FEFF and U+0085), and the TypeScript rules decide what a valid guess or
/// name is, so the C# rules use the same list.
/// </summary>
public static class JsText
{
    public static bool IsWhitespace(char c)
    {
        switch (c)
        {
            case '\u0009': // tab
            case '\u000A': // line feed
            case '\u000B': // vertical tab
            case '\u000C': // form feed
            case '\u000D': // carriage return
            case '\u0020': // space
            case '\u00A0': // no-break space
            case '\u1680': // ogham space
            case '\u2000': // en quad
            case '\u2001': // em quad
            case '\u2002': // en space
            case '\u2003': // em space
            case '\u2004': // three-per-em space
            case '\u2005': // four-per-em space
            case '\u2006': // six-per-em space
            case '\u2007': // figure space
            case '\u2008': // punctuation space
            case '\u2009': // thin space
            case '\u200A': // hair space
            case '\u2028': // line separator
            case '\u2029': // paragraph separator
            case '\u202F': // narrow no-break space
            case '\u205F': // medium mathematical space
            case '\u3000': // ideographic space
            case '\uFEFF': // byte order mark
                return true;
            default:
                return false;
        }
    }

    public static string Trim(string text)
    {
        int start = 0;
        int end = text.Length;
        while (start < end && IsWhitespace(text[start])) start++;
        while (end > start && IsWhitespace(text[end - 1])) end--;
        return text.Substring(start, end - start);
    }

    /// <summary>Replaces every run of whitespace with one space.</summary>
    public static string CollapseWhitespace(string text)
    {
        var result = new StringBuilder();
        bool inSpace = false;
        foreach (char c in text)
        {
            if (IsWhitespace(c))
            {
                if (!inSpace) result.Append(' ');
                inSpace = true;
            }
            else
            {
                result.Append(c);
                inSpace = false;
            }
        }
        return result.ToString();
    }
}
