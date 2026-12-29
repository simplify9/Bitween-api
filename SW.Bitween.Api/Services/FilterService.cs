using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using System.Xml.XPath;
using Newtonsoft.Json;
using SW.PrimitiveTypes;
using SW.Bitween.Model;

namespace SW.Bitween
{
    public class FilterService(IInfolinkCache cache)
    {
        readonly IInfolinkCache _cache = cache;

        // CSV and Other are carried, never read: there is nothing to promote and no filter
        // that could pass, so only what asked for the type unconditionally picks it up.
        static IExchangePayloadReader ReaderFor(Domain.Document doc, XchangeFile xchangeFile) => doc.DocumentFormat switch
        {
            DocumentFormat.Xml => new XmlExchangePayloadReader(xchangeFile.Data, NativeAdapters.ParsedPayload.Of(xchangeFile)),
            DocumentFormat.Json => new JsonExchangePayloadReader(xchangeFile.Data, NativeAdapters.ParsedPayload.Of(xchangeFile)),
            _ => null,
        };

        /// <summary>
        /// Whether a file of this information type meets a condition - a Then step's, read from what it
        /// passes on. A file that can't be read for values meets none.
        /// </summary>
        public async Task<bool> Matches(int documentId, XchangeFile xchangeFile, IPropertyMatchSpecification condition)
        {
            var reader = ReaderFor(await _cache.DocumentByIdAsync(documentId), xchangeFile);
            return reader != null && reader.CanGetValues() && condition.IsMatch(reader);
        }

        /// <summary>
        /// What a file of this information type has under a promoted property, or null when it has no
        /// value there, can't be read for values, or the type no longer promotes it.
        /// </summary>
        public async Task<string> PromotedValue(int documentId, XchangeFile xchangeFile, string property)
        {
            var document = await _cache.DocumentByIdAsync(documentId);
            var path = document.PromotedProperties?.FirstOrDefault(p => p.Key.Equals(property, StringComparison.OrdinalIgnoreCase)).Value;
            var reader = path == null ? null : ReaderFor(document, xchangeFile);
            return reader != null && reader.CanGetValues() && reader.TryGetValue(path, out var value) ? value : null;
        }

        /// <param name="rehearsing">A mirror's rehearsal traffic, which also takes the routes of gateways the copy switched off.</param>
        /// <param name="brokerGatewayId">
        /// The bus gateway whose broker the message came from, or null for Bitween's internal bus. A
        /// broker's message runs that gateway's routes and nothing else; one on the internal bus runs
        /// the routes of the gateways listening there, and the subscriptions that run by information
        /// type. Each source reaches only what was set up on it.
        /// </param>
        public async Task<FilterResult> Filter(int documentId, XchangeFile xchangeFile, bool rehearsing = false,
            int? brokerGatewayId = null)
        {
            if (xchangeFile is null)
                throw new ArgumentNullException(nameof(xchangeFile));


            var doc = await _cache.DocumentByIdAsync(documentId);
            var propReader = ReaderFor(doc, xchangeFile);

            var filterResult = new FilterResult();

            // A JSON type whose payload isn't an object (CSV, XML, an array) reaches nobody here,
            // unfiltered or not. Kept on purpose: clients run such types today, and letting those
            // payloads through would start subscriptions that have never run. Switching the type
            // to CSV or Other is how they opt in.
            if (propReader != null && !propReader.CanGetValues())
                return filterResult;

            foreach (var pp in propReader == null ? new Dictionary<string, string>() : doc.PromotedProperties)
            {
                string ppValue;
                try
                {
                    propReader.TryGetValue(pp.Value, out ppValue);
                }
                catch (Exception ex) when (ex is JsonException || ex is XPathException)
                {
                    // A path the reader cannot parse throws out of it rather than returning false,
                    // and unhandled it reached the caller as a bare 400 naming nothing - on every
                    // message of this information type, since the bad path is on the type itself.
                    // Which property is broken is the one thing needed to fix it.
                    throw new SWValidationException("INVALID_PROMOTED_PROPERTY_PATH",
                        $"Promoted property '{pp.Key}' on information type '{doc.Name}' has a path that cannot be read: '{pp.Value}'. {ex.Message}");
                }

                // A path that simply doesn't match this payload is not an error: an information
                // type promotes what its documents *may* carry, and TryGetValue reports that by
                // returning false, leaving the property null. Only an unreadable path throws.

                // Stored as the payload sent it. It used to be lower-cased here, which was
                // only ever to pair with the lower-cased term in Xchanges/Search - nothing
                // matches on this dictionary (match expressions read the payload directly),
                // so the one thing it changed was what every screen displays: an order for
                // "Acme Retail" listed as "acme retail". Search now lower-cases the column
                // instead, which keeps it case-insensitive without rewriting the data.
                filterResult.Properties.Add(pp.Key, ppValue);
            }

            var subs = brokerGatewayId == null ? await _cache.ListSubscriptionsByDocumentAsync(documentId) : [];

            var matches = subs.Where(sub =>
            {
                // An integration with an entry point of its own is never started by a document
                // merely arriving on its information type - it is started through that entry
                // point, which is what decides it should run at all:
                //
                //   BusGateway     - its gateway's routes (route filter + optional partner)
                //   Receiving      - its schedule, via ReceivingJob
                //   GatewayApiCall - a partner calling the gateway it is attached to
                //   ApiCall        - its own partner posting to Xchanges/Update, which runs the
                //                    subscription belonging to the caller (legacy GatewayApiCall)
                //   Response       - the subscription whose delivery response it is handed
                //
                // All five are started by name. Auto-matching them as well ran them a second time,
                // on traffic addressed to nobody: a scheduled job publishing the very message type
                // it is bound to fed itself forever, and an ApiCall integration belonging to one
                // partner ran on another partner's message.
                // Both stayed hidden only while those handlers happened to be unreachable. The
                // second run also arrived without the partner the entry point would have passed,
                // so every {{partner.…}} in its adapters stayed a literal token.
                //
                // Internal keeps matching. Reacting to a document of its type arriving is the
                // whole definition of the type - it has no other trigger. Aggregation is driven
                // by AggregationJob.
                if (sub.Type is SubscriptionType.BusGateway
                    or SubscriptionType.Receiving
                    or SubscriptionType.GatewayApiCall
                    or SubscriptionType.ApiCall
                    or SubscriptionType.Response)
                    return false;

                var exp = sub.BackwardCompatibleMatchExpression(doc);
                return exp == null || (propReader != null && exp.IsMatch(propReader));
            }).ToArray();

            foreach (var subscription in matches)
            {
                filterResult.Hits.Add(subscription.Id);
            }

            // Bus-gateway routes: run the assigned subscription (optionally with a partner's values)
            // for every route whose filter matches. A null filter matches all messages on the doc.
            var routes = rehearsing && Services.Mirror.MirrorTraffic.SwitchedOffGateways is { } switchedOff
                ? await _cache.ListBusGatewayRoutesByDocumentAsync(documentId, switchedOff)
                : await _cache.ListBusGatewayRoutesByDocumentAsync(documentId);
            // Only the gateways of the source it came from. Not in a rehearsal: a sample doesn't say
            // which source it came in by on prod, so every gateway of its type runs, as before.
            var fromHere = rehearsing ? null : await _cache.BusGatewaysFedByAsync(documentId, brokerGatewayId);
            // Per gateway, because a fallback takes what no other route of its own gateway took.
            foreach (var gateway in routes
                         .Where(r => !r.Inactive && (fromHere == null || (r.BusGatewayId is { } id && fromHere.Contains(id))))
                         .GroupBy(r => r.BusGatewayId))
            {
                // A route whose subscription is switched off takes nothing, so the fallback still can,
                // as on API gateways, jobs and Then steps.
                var running = new List<Domain.Gateway.Route>();
                foreach (var r in gateway)
                    if (await _cache.SubscriptionByIdAsync(r.SubscriptionId) != null) running.Add(r);
                var taken = running.Where(r => !r.Fallback &&
                    (r.MatchExpression == null || (propReader != null && r.MatchExpression.IsMatch(propReader)))).ToList();
                if (taken.Count == 0 && running.FirstOrDefault(r => r.Fallback) is { } fallback)
                    taken.Add(fallback);

                foreach (var route in taken)
                {
                    filterResult.GatewayHits.Add(new GatewayHit
                    {
                        SubscriptionId = route.SubscriptionId,
                        PartnerId = route.PartnerId,
                        RouteId = route.Id,
                    });
                }
            }

            return filterResult;
        }
    }
}