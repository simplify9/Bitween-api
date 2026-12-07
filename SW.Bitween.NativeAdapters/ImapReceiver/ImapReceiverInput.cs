using System.ComponentModel;
using System.ComponentModel.DataAnnotations;

namespace SW.Bitween.NativeAdapters.ImapReceiver;

public class ImapReceiverInput
{
    [Required]
    [Description("IMAP server hostname, for example outlook.office365.com or imap.gmail.com.")]
    public string Host { get; set; } = string.Empty;

    [DefaultValue("implicit")]
    [Description("implicit for IMAP over TLS from the first byte (usually port 993), or explicit for IMAP that upgrades the connection with STARTTLS (usually port 143). Credentials are never sent unencrypted.")]
    public string Encryption { get; set; } = "implicit";

    [Description("The server's port. 993 with implicit TLS, 143 with explicit, when empty.")]
    public int? Port { get; set; }

    [Description("The SHA-256 thumbprint of the server's certificate, in hex. When set, exactly that certificate is trusted, a self-signed one included, and any other is refused before credentials are sent. When empty, the certificate must be valid.")]
    public string? CertificateThumbprint { get; set; }

    [DefaultValue("password")]
    [Description("How to sign in: password (Username and Password), oauth2-microsoft (an app registration with IMAP.AccessAsApp: TenantId, ClientId, ClientSecret), or oauth2-google (a service account with domain-wide delegation: ServiceAccountJson).")]
    public string AuthType { get; set; } = "password";

    [Required]
    [Description("The account to sign in as. With OAuth2, the mailbox's email address.")]
    public string Username { get; set; } = string.Empty;

    [Secure]
    [Description("The account's password, or an app password. Used with AuthType password.")]
    public string? Password { get; set; }

    [Description("The Microsoft Entra tenant id or domain. Used with AuthType oauth2-microsoft.")]
    public string? TenantId { get; set; }

    [Description("The app registration's application (client) id. Used with AuthType oauth2-microsoft.")]
    public string? ClientId { get; set; }

    [Secure]
    [Description("The app registration's client secret. Used with AuthType oauth2-microsoft.")]
    public string? ClientSecret { get; set; }

    [Secure]
    [Description("The service account's JSON key, as downloaded. Used with AuthType oauth2-google; the service account acts as Username through domain-wide delegation.")]
    public string? ServiceAccountJson { get; set; }

    [DefaultValue("INBOX")]
    [Description("The folder to read.")]
    public string Folder { get; set; } = "INBOX";

    [DefaultValue("mark-read")]
    [Description("What happens to a message once it was taken in: mark-read, or move to MoveToFolder. Messages are never deleted.")]
    public string AfterRead { get; set; } = "mark-read";

    [Description("The folder messages are moved to with AfterRead move. Created when missing.")]
    public string? MoveToFolder { get; set; }

    [Description("A label for this mailbox, passed on with every message as Mailbox. Username when empty.")]
    public string? Mailbox { get; set; }

    [DefaultValue(50)]
    [Description("Maximum number of messages to fetch per polling batch.")]
    public int BatchSize { get; set; } = 50;
}
