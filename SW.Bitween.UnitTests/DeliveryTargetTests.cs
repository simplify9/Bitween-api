using System.Collections.Generic;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using SW.Bitween.Services;

namespace SW.Bitween.UnitTests;

/// <summary>
/// A route card's delivery address says where, and nothing a stranger could use: no sign-in, no query
/// string, no webhook address.
/// </summary>
[TestClass]
public class DeliveryTargetTests
{
    static string Of(string handlerId, params (string Key, string Value)[] properties)
    {
        var map = new Dictionary<string, string>();
        foreach (var (key, value) in properties) map[key] = value;
        return DeliveryTarget.Of(handlerId, map);
    }

    [TestMethod]
    public void An_http_delivery_reads_as_its_host_and_path_without_sign_in_or_query()
    {
        Assert.AreEqual("erp.example.com:8443/api/orders",
            Of("NativeHttpHandler", ("Url", "https://user:secret@erp.example.com:8443/api/orders/?apiKey=abc")));
        Assert.AreEqual("{{partner.host}}/orders", Of("NativeHttpHandler", ("Url", "{{partner.host}}/orders?key=x")));
    }

    [TestMethod]
    public void An_upload_reads_as_its_host_and_folder_a_bucket_or_a_container()
    {
        Assert.AreEqual("sftp.acme.com/in/orders", Of("NativeSftpUploadHandler", ("Host", "sftp.acme.com"), ("TargetPath", "/in/orders"), ("Password", "p")));
        Assert.AreEqual("s3://acme-drop/2026", Of("NativeS3UploadHandler", ("BucketName", "acme-drop"), ("FolderName", "2026"), ("SecretAccessKey", "k")));
        Assert.AreEqual("orders", Of("NativeAzureBlobUploadHandler", ("ContainerName", "orders"), ("ConnectionString", "AccountKey=x")));
    }

    [TestMethod]
    public void A_webhook_says_only_where_it_posts_and_a_custom_adapter_nothing()
    {
        Assert.AreEqual("Slack", Of("NativeSlackMessageHandler", ("WebhookUrl", "https://hooks.slack.com/services/SECRET")));
        Assert.IsNull(Of("acme.custom.handler", ("Url", "https://somewhere")));
        Assert.IsNull(Of(null));
    }
}
