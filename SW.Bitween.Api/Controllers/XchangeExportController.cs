using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Net.Http.Headers;
using SW.Bitween.Domain;
using SW.Bitween.Model;
using SW.Bitween.Resources.Xchanges;
using SW.PrimitiveTypes;

namespace SW.Bitween.Controllers;

/// <summary>
/// The files of several exchanges as one zip, for the exchange list's "Export files": one folder per
/// exchange, named like its archive (<c>{main value}_{id}</c>), holding <c>input</c>, <c>mapped</c>
/// and <c>handled</c> - whichever it has. <see cref="Check"/> says beforehand how many exchanges are
/// older than storage keeps their files, so the person hears it before choosing to export. Files missing
/// anyway, or for another reason, are listed in <c>missing.txt</c>, so one of them never costs the rest.
/// </summary>
/// <remarks>
/// <para>
/// A controller rather than a CqApi handler, which can only return a file held whole in memory: this
/// streams each file from storage into the response as it's read. Its literal route outranks CqApi's
/// <c>{prefix}/{resource}/{token}</c>, the way <see cref="FileLinksController"/>'s does.
/// </para>
/// <para>
/// Refusals answer the way CqApi does - 401 without the permission, 400 with <c>{ code: [message] }</c>
/// - so the client reads them like any other call. They're all decided before the first byte is sent.
/// </para>
/// </remarks>
[ApiController]
[Route("api/xchanges/export")]
public class XchangeExportController(BitweenDbContext dbContext, RequestContext requestContext,
    XchangeService xchangeService, StorageRetention storageRetention, ILogger<XchangeExportController> logger)
    : ControllerBase
{
    /// <summary>
    /// The most exchanges one zip takes when asked directly - the bulk retry's ceiling, for the same
    /// reason: every file is read from storage in sequence, inside the one request.
    /// </summary>
    public const int Limit = 500;

    /// <summary>
    /// The most one zip takes carried on in the background, as the admin UI asks for it. The zip is built
    /// on the node's temporary disk and kept in storage, and the browser downloads it from a link, straight
    /// to disk; <see cref="MaxBytes"/> is what stops a zip of large files first.
    /// </summary>
    public const int MaxInBackground = 50_000;

    /// <summary>
    /// The largest zip built: a file that would take it past this is left out, and so are the exchanges
    /// after the zip reaches it, with missing.txt saying so. Well inside the 2 GB of temporary disk the
    /// Helm chart gives a node, with <see cref="BuildingInBackground"/> keeping it to one zip at a time.
    /// Set lower by tests.
    /// </summary>
    public static long MaxBytes { get; internal set; } = 1L << 30;

    /// <summary>
    /// One export built in the background on a node at a time: each is up to <see cref="MaxBytes"/> on
    /// its temporary disk, and two at once could fill it. Exports asked directly stream to the browser
    /// instead, and take no disk.
    /// </summary>
    internal static readonly SemaphoreSlim BuildingInBackground = new(1, 1);

    /// <summary>How often an export waiting its turn says so, which keeps its time limit from running out. Set shorter by tests.</summary>
    internal static TimeSpan SayWaitingEvery { get; set; } = TimeSpan.FromSeconds(5);

    public const string MissingList = "missing.txt";

    private static readonly Regex Extension = new(@"^\.[A-Za-z0-9]{1,10}$");

    /// <summary>
    /// What an export of <paramref name="request"/> would hold, asked before it's downloaded: how many
    /// exchanges it takes, and how many are older than the bucket's rule keeps their files. Refuses what
    /// the export in the background would refuse, past <see cref="MaxInBackground"/>.
    /// </summary>
    [HttpPost("check")]
    public async Task<IActionResult> Check([FromBody] XchangeFilesExport request)
    {
        // Checked against what the admin UI's export then takes, in the background.
        var (ids, refusal) = await Resolve(request, MaxInBackground);
        if (refusal != null) return refusal;

        var xchanges = await dbContext.Set<Xchange>().AsNoTracking().Where(x => ids.Contains(x.Id)).ToListAsync();
        var rules = await storageRetention.GetAsync();
        var now = DateTime.UtcNow;
        // The days of the rule that deleted each exchange's files, for those it has.
        var deletedAfter = xchanges
            .Select(x => rules.RuleFor(xchangeService.FileKey(x, XchangeFileType.Input)) is { } rule &&
                         (now - x.StartedOn).TotalDays >= rule.Days ? rule.Days : (int?)null)
            .OfType<int>().ToList();
        var days = deletedAfter.Distinct().ToList();

        return Ok(new XchangeFilesExportCheck
        {
            Count = xchanges.Count,
            WithoutFiles = deletedAfter.Count,
            KeptDays = days.Count == 1 ? days[0] : null
        });
    }

    [HttpPost]
    public async Task<IActionResult> Post([FromBody] XchangeFilesExport request)
    {
        var background = Services.Background.BackgroundRequestScope.Current;
        var (ids, refusal) = await Resolve(request, background != null ? MaxInBackground : Limit);
        if (refusal != null) return refusal;
        if (background == null) return await Build(ids, background);

        // Its turn on this node's temporary disk. Cancelled while it waits, it builds no zip but an
        // empty one whose missing.txt says so, as a cancel part way does.
        var held = false;
        try
        {
            while (!(held = await BuildingInBackground.WaitAsync(SayWaitingEvery, background.CancelRequested)))
                background.Progress(0, ids.Count, "Waiting for another export on this server to finish");
        }
        catch (OperationCanceledException)
        {
        }

        try
        {
            return await Build(ids, background);
        }
        finally
        {
            if (held) BuildingInBackground.Release();
        }
    }

    private async Task<IActionResult> Build(List<string> ids, Services.Background.BackgroundRequestScope background)
    {
        var xchanges = await dbContext.Set<Xchange>().AsNoTracking()
            .Where(x => ids.Contains(x.Id)).OrderByDescending(x => x.StartedOn).ToListAsync();
        var results = await dbContext.Set<XchangeResult>().AsNoTracking()
            .Where(r => ids.Contains(r.Id)).ToDictionaryAsync(r => r.Id);
        var promoted = await dbContext.Set<XchangePromotedProperties>().AsNoTracking()
            .Where(p => ids.Contains(p.Id)).ToDictionaryAsync(p => p.Id);
        var documentIds = xchanges.Select(x => x.DocumentId).Distinct().ToList();
        var mainProperties = await dbContext.Set<Document>().AsNoTracking()
            .Where(d => documentIds.Contains(d.Id))
            .ToDictionaryAsync(d => d.Id, d => d.PromotedProperties?.Keys.FirstOrDefault());

        var missing = ids.Except(xchanges.Select(x => x.Id))
            .Select(id => $"{id}: this exchange no longer exists.").ToList();

        // Exchange files leave Bitween here, so who took which is recorded before they do.
        await dbContext.RecordNowAsync(requestContext, OperatorAction.Export,
            xchanges.Count == 1 ? xchanges[0].Id : $"{xchanges.Count} exchanges",
            string.Join(", ", xchanges.Take(20).Select(x => x.Id)) + (xchanges.Count > 20 ? ", …" : ""));

        Response.ContentType = "application/zip";
        Response.Headers.ContentDisposition = new ContentDispositionHeaderValue("attachment")
        {
            FileName = $"exchanges-{DateTime.UtcNow.ToString("yyyy-MM-dd-HHmmss", CultureInfo.InvariantCulture)}.zip"
        }.ToString();

        var aborted = HttpContext.RequestAborted;
        var body = new HeldSyncWrites(Response.Body);
        await using (var zip = await ZipArchive.CreateAsync(body, ZipArchiveMode.Create, leaveOpen: true,
                         entryNameEncoding: null, aborted))
        {
            // In the background, as the admin UI asks for it: says how far it has got, and a cancel
            // ends it between exchanges - with what it took so far, and missing.txt saying so.
            var exported = 0;
            foreach (var xchange in xchanges)
            {
                background?.Progress(exported, xchanges.Count, $"{exported:n0} of {xchanges.Count:n0} exchanges");
                if (background?.CancelRequested.IsCancellationRequested == true)
                {
                    missing.Add($"The export was cancelled after {exported} of {xchanges.Count} exchanges; the rest aren't here.");
                    break;
                }

                if (body.Written > MaxBytes)
                {
                    missing.Add($"The zip reached {Size(MaxBytes)} after {exported} of {xchanges.Count} exchanges, " +
                                "the most one export builds; the rest aren't here. Export them separately.");
                    break;
                }

                exported++;
                var mainProperty = mainProperties.GetValueOrDefault(xchange.DocumentId);
                var mainValue = mainProperty == null ? null : promoted.GetValueOrDefault(xchange.Id)?.Properties?.GetValueOrDefault(mainProperty);
                var folder = ExchangeArchive.BaseName(mainValue, xchange.Id);

                await Add(zip, body, xchange, XchangeFileType.Input, $"{folder}/input",
                    xchange.InputName, xchange.InputSize, xchange.InputContentType, missing, aborted);

                if (!results.TryGetValue(xchange.Id, out var result)) continue;
                await Add(zip, body, xchange, XchangeFileType.Output, $"{folder}/mapped",
                    result.OutputName, result.OutputSize, result.OutputContentType, missing, aborted,
                    result.NotStoredReason(XchangeFileType.Output));
                await Add(zip, body, xchange, XchangeFileType.Response, $"{folder}/handled",
                    result.ResponseName, result.ResponseSize, result.ResponseContentType, missing, aborted,
                    result.NotStoredReason(XchangeFileType.Response));
            }

            background?.Progress(exported, xchanges.Count, $"{exported:n0} of {xchanges.Count:n0} exchanges");

            if (missing.Count > 0)
            {
                await using var list = await zip.CreateEntry(MissingList).OpenAsync(aborted);
                await list.WriteAsync(Encoding.UTF8.GetBytes(
                    "These files of the exported exchanges aren't in this zip:\n\n" + string.Join("\n", missing) + "\n"), aborted);
            }
        }

        await body.FlushAsync(aborted);
        return new EmptyResult();
    }

    /// <summary>
    /// One file into the zip, named <paramref name="path"/> plus the extension its own name or content type
    /// gives. A file the exchange never had is left out; one storage no longer has, or never got because it
    /// couldn't be stored after the delivery (<paramref name="notStored"/>), goes on the missing list.
    /// </summary>
    private async Task Add(ZipArchive zip, HeldSyncWrites body, Xchange xchange, XchangeFileType type, string path,
        string name, int size, string contentType, List<string> missing, CancellationToken aborted, string notStored = null)
    {
        if (notStored != null)
        {
            missing.Add($"{path + ExtensionOf(name, contentType)}: it was delivered, but could not be stored: {notStored}");
            return;
        }

        if (size == 0) return;
        path += ExtensionOf(name, contentType);

        // Checked before it is read rather than after: one large file could otherwise take the zip, and
        // the disk it is built on, well past the limit. Its stored size; compressed, it may be less.
        if (body.Written + size > MaxBytes)
        {
            missing.Add($"{path}: left out, since it would take the zip past {Size(MaxBytes)}, the most one export builds. " +
                        "Export this exchange on its own.");
            return;
        }

        Stream file;
        try
        {
            file = await xchangeService.OpenFile(xchange, type);
        }
        catch (SWValidationException gone)
        {
            missing.Add($"{path}: {gone.Validations.First().Value}");
            return;
        }
        catch (Exception) when (!aborted.IsCancellationRequested)
        {
            // Logged by OpenFile.
            missing.Add($"{path}: it couldn't be read from storage.");
            return;
        }

        await using (file)
        {
            var entry = zip.CreateEntry(path);
            await using var into = await entry.OpenAsync(aborted);
            try
            {
                await file.CopyToAsync(into, aborted);
            }
            catch (Exception ex) when (!aborted.IsCancellationRequested)
            {
                logger.LogError(ex, "Reading the {FileType} file of xchange {XchangeId} stopped part-way through an export.",
                    type, xchange.Id);
                missing.Add($"{path}: storage stopped sending it part-way, so the copy in this zip is incomplete.");
            }
        }
    }

    private static string Size(long bytes) =>
        bytes >= 1L << 30 ? $"{bytes / (1L << 30)} GB" : bytes >= 1L << 20 ? $"{bytes / (1L << 20)} MB" : $"{bytes:n0} bytes";

    /// <summary>The file's own extension when it has a plain one, or else one for its content type.</summary>
    private static string ExtensionOf(string name, string contentType)
    {
        var own = Path.GetExtension(name ?? string.Empty);
        if (Extension.IsMatch(own)) return own.ToLowerInvariant();

        return (contentType ?? string.Empty).ToLowerInvariant() switch
        {
            var type when type.Contains("json") => ".json",
            var type when type.Contains("xml") => ".xml",
            var type when type.Contains("csv") => ".csv",
            var type when type.StartsWith("text/") => ".txt",
            _ => string.Empty
        };
    }

    /// <summary>The exchanges <paramref name="request"/> selects, up to <paramref name="limit"/>, or why it can't be exported.</summary>
    private async Task<(List<string> Ids, IActionResult Refusal)> Resolve(XchangeFilesExport request, int limit)
    {
        try
        {
            await requestContext.EnsurePermission(dbContext, Model.Permissions.Exchanges.View);
        }
        catch (SWUnauthorizedException)
        {
            return (null, Unauthorized());
        }

        var selection = new XchangeSelection(dbContext);
        var ids = await selection.Resolve(request, limit);
        if (ids.Count == 0) return (null, Refuse("NOTHING_SELECTED", "Select at least one exchange to export."));
        if (ids.Count > limit)
        {
            var count = XchangeSelection.SearchOf(request) is null ? ids.Count : await selection.Count(request, limit);
            return (null, Refuse("TOO_MANY",
                $"{count:n0} exchanges is more than the {limit:n0} one export can take. Narrow the filter and export the rest after."));
        }

        return (ids, null);
    }

    private BadRequestObjectResult Refuse(string code, string message)
    {
        ModelState.AddModelError(code, message);
        return BadRequest(ModelState);
    }

    /// <summary>
    /// The response body, for the zip. Even through its async methods the zip closes each entry with a
    /// synchronous write, which the response body refuses: those few bytes are held here and go out with
    /// the next asynchronous write, so nothing blocks a thread and the file contents still stream.
    /// </summary>
    private sealed class HeldSyncWrites(Stream response) : Stream
    {
        private readonly MemoryStream _held = new();

        /// <summary>How many bytes of zip have been written so far.</summary>
        public long Written { get; private set; }

        public override bool CanRead => false;
        public override bool CanSeek => false;
        public override bool CanWrite => true;
        public override long Length => throw new NotSupportedException();

        public override long Position
        {
            get => throw new NotSupportedException();
            set => throw new NotSupportedException();
        }

        public override void Write(byte[] buffer, int offset, int count)
        {
            _held.Write(buffer, offset, count);
            Written += count;
        }

        public override void Write(ReadOnlySpan<byte> buffer)
        {
            _held.Write(buffer);
            Written += buffer.Length;
        }

        /// <summary>Nothing to do until the next asynchronous write or flush.</summary>
        public override void Flush()
        {
        }

        public override async ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
        {
            await SendHeld(cancellationToken);
            await response.WriteAsync(buffer, cancellationToken);
            Written += buffer.Length;
        }

        public override Task WriteAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken) =>
            WriteAsync(buffer.AsMemory(offset, count), cancellationToken).AsTask();

        public override async Task FlushAsync(CancellationToken cancellationToken)
        {
            await SendHeld(cancellationToken);
            await response.FlushAsync(cancellationToken);
        }

        private async Task SendHeld(CancellationToken cancellationToken)
        {
            if (_held.Length == 0) return;
            await response.WriteAsync(_held.GetBuffer().AsMemory(0, (int)_held.Length), cancellationToken);
            _held.SetLength(0);
        }

        public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
    }
}
