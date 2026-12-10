namespace SW.Bitween.Model;

/// <summary>The message has no value at the path: missing, null or blank.</summary>
public class NotExistsSpec(string path) : IPropertyMatchSpecification
{
    public string Path { get; private set; } = path;

    public bool IsMatch(IExchangePayloadReader reader)
    {
        reader.TryGetValue(Path, out var value);

        return value == null;
    }

    public string Name => "not_exists";

    public override string ToString()
    {
        return $"{Path} has no value";
    }
}
