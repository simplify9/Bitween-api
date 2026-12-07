using System;
using System.Net;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;

namespace SW.Bitween.Services.Connections;

/// <summary>
/// <c>/oauth-callback</c> for approvals an app started through the API: finished here, on the server,
/// without a Bitween session, and the browser sent on to the app. The same address the UI's own
/// approvals come back to, so a provider has one redirect URI registered for both; anything that
/// isn't an app's approval goes on to the UI's page as before.
/// </summary>
public class ConnectionApprovalCallback(RequestDelegate next)
{
    public async Task InvokeAsync(HttpContext context)
    {
        var request = context.Request;
        if (!HttpMethods.IsGet(request.Method)
            || !request.Path.Equals(ConnectionTokens.CallbackPath, StringComparison.OrdinalIgnoreCase)
            || !ConnectionTokens.IsApprovalState(request.Query["state"]))
        {
            await next(context);
            return;
        }

        var outcome = await context.RequestServices.GetRequiredService<ConnectionTokens>().FinishApprovalAsync(
            request.Query["code"], request.Query["state"], request.Query["error"], DateTimeOffset.UtcNow, context.RequestAborted);
        await Answer(context, outcome);
    }

    /// <summary>The redirect, or the page saying why there's none. Neither is cached, nor leaks this address as a referrer.</summary>
    public static async Task Answer(HttpContext context, ConnectionTokens.ApprovalOutcome outcome)
    {
        var response = context.Response;
        response.Headers.CacheControl = "no-store";
        response.Headers["Referrer-Policy"] = "no-referrer";
        if (outcome.RedirectTo is { } to)
        {
            response.Redirect(to.AbsoluteUri);
            return;
        }

        response.StatusCode = StatusCodes.Status400BadRequest;
        response.ContentType = "text/html; charset=utf-8";
        // Plain, with nothing from the request in it: whoever lands here came from a provider, not from Bitween's UI.
        await response.WriteAsync(
            "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">" +
            "<title>Approval not finished</title></head>" +
            "<body style=\"font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;line-height:1.5;color:#1f2937\">" +
            "<h1 style=\"font-size:1.25rem\">This approval didn't finish</h1>" +
            $"<p>{WebUtility.HtmlEncode(outcome.Problem)}</p>" +
            "<p>Nothing was changed. Close this page and go back to the app you started from.</p></body></html>");
    }
}
