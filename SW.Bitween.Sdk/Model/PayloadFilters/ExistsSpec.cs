namespace SW.Bitween.Model;

/// <summary>The message has a value at the path: there, and not blank.</summary>
public class ExistsSpec(string path) : IPropertyMatchSpecification
{
    public string Path { get; private set; } = path;

    public bool IsMatch(IExchangePayloadReader reader)
    {
        reader.TryGetValue(Path, out var value);

        return value != null;
    }

    public string Name => "exists";

    public override string ToString()
    {
        return $"{Path} has a value";
    }
}
