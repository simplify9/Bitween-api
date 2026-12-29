using System.Collections.Generic;
using SW.PrimitiveTypes;
using System.Threading.Tasks;
using SW.EfCoreExtensions;
using System.Linq;
using System.Reflection.Metadata;
using Microsoft.EntityFrameworkCore;
using Newtonsoft.Json;
using SW.Bitween.Domain;
using SW.Bitween.Model;
using SW.Bitween.Services;
using SW.Bitween.Services.Mirror;
using Document = SW.Bitween.Domain.Document;

namespace SW.Bitween.Resources.Subscriptions
{
    public class Search : ISearchyHandler
    {
        private readonly BitweenDbContext _dbContext;
        private readonly RequestContext _requestContext;
        private readonly AdapterSecretProperties _secrets;
        private readonly MirrorService _mirror;
        private readonly List<string> _edgeCaseProperties;

        public Search(BitweenDbContext dbContext, RequestContext requestContext, AdapterSecretProperties secrets, MirrorService mirror)
        {
            _dbContext = dbContext;
            _requestContext = requestContext;
            _secrets = secrets;
            _mirror = mirror;

            _edgeCaseProperties = new List<string>
            {
                "rawsubscriptionproperties",
                "rawfiltersproperties",
                "name"
            };
        }


        public async Task<object> Handle(SearchyRequest searchyRequest, bool lookup = false, string searchPhrase = null)
        {
            // Lookup returns only id/name pairs, which pickers across the app rely on;
            // the full list is the data, so that's what the view permission covers.
            if (!lookup)
                await _requestContext.EnsurePermission(_dbContext, Model.Permissions.Subscriptions.View);
            await _mirror.FilterAsync(searchyRequest, "subscriptions", _requestContext, _dbContext);

            var query = from subscriber in _dbContext.Set<Subscription>()
                join document in _dbContext.Set<Document>() on subscriber.DocumentId equals document.Id
                select new SubscriptionSearch
                {
                    Id = subscriber.Id,
                    Name = subscriber.Name,
                    Type = subscriber.Type,
                    DocumentId = subscriber.DocumentId,
                    DocumentName = document.Name,
                    HandlerId = subscriber.HandlerId,
                    DataSourceId = subscriber.DataSourceId,
                    Inactive = subscriber.Inactive,
                    MapperId = subscriber.MapperId,
                    ValidatorId = subscriber.ValidatorId,
                    HandlerVersion = subscriber.HandlerVersion,
                    MapperVersion = subscriber.MapperVersion,
                    ValidatorVersion = subscriber.ValidatorVersion,
                    AggregationForId = subscriber.AggregationForId,
                    Temporary = subscriber.Temporary,
                    // The next-fire time of the other scheduled type. Left out, an aggregation
                    // row had no next run to show at all - ReceiveOn is only ever set for
                    // Receiving, and the list page reads one field for both.
                    AggregateOn = subscriber.AggregateOn,
                    AggregationTarget = subscriber.AggregationTarget,
                    PausedOn = subscriber.PausedOn,
                    PausedAutomatically = subscriber.PausedAutomatically,
                    AutoPauseAfterFailures = subscriber.AutoPauseAfterFailures,
                    ExpectTraffic = subscriber.ExpectTraffic,
                    QuietSince = subscriber.QuietSince,
                    IsRunning = subscriber.IsRunning,
                    // As SubscriptionFailures counts it: a delivery subscription set to auto-pause
                    // counts its failures on its results, and a success no longer writes the row
                    // back to 0, so the latest result says where the run stands.
                    ConsecutiveFailures = subscriber.AutoPauseAfterFailures == null || subscriber.ConsecutiveFailures == 0
                        ? subscriber.ConsecutiveFailures
                        : _dbContext.Set<XchangeResult>()
                              .Where(r => r.SubscriptionId == subscriber.Id)
                              .OrderByDescending(r => r.FinishedOn)
                              .Select(r => r.ConsecutiveFailures)
                              .FirstOrDefault() ?? subscriber.ConsecutiveFailures,
                    LastException = subscriber.LastException,
                    RetryPolicyId = subscriber.RetryPolicyId,
                    MapperProperties = subscriber.MapperProperties.ToKeyAndValueCollection(),
                    HandlerProperties = subscriber.HandlerProperties.ToKeyAndValueCollection(),
                    ValidatorProperties = subscriber.ValidatorProperties.ToKeyAndValueCollection(),
                    DocumentFilter = subscriber.DocumentFilter.ToKeyAndValueCollection(),
                    MatchExpression = subscriber.MatchExpression,
                    PartnerId = subscriber.PartnerId,
                    CategoryId = subscriber.CategoryId,
                    WorkGroupId =  subscriber.WorkGroupId,
                    CategoryDescription = subscriber.Category.Description,
                    CategoryCode = subscriber.Category.Code,
                    CustomRetryPolicy = subscriber.CustomRetryPolicy,
                    ResponseMessageTypeName = subscriber.ResponseMessageTypeName,
                    RunOnBadResponses = subscriber.RunOnBadResponses,
                };

            query = query.AsNoTracking().AsQueryable();

            var edgeCaseFilters = HandleSearchyEdgeCases(searchyRequest.Conditions);

            if (lookup)
            {
                return await query.OrderBy(s => s.Name)
                    .Search(searchyRequest.Conditions)
                    .ToDictionaryAsync(k => k.Id.ToString(), v => v.Name);
            }


            var count = await query.Search(searchyRequest.Conditions).CountAsync();

            if (edgeCaseFilters.Any())
            {
                return await SearchWithEdgeCases(query, edgeCaseFilters, searchyRequest);
            }

            var result = await query.Search(searchyRequest.Conditions, searchyRequest.Sorts, searchyRequest.PageSize,
                searchyRequest.PageIndex).ToListAsync();
            await AttachSchedules(result);
            await AttachReadPartners(result);
            StripAdapterProperties(result);

            return new SearchyResponse<SubscriptionSearch>
            {
                TotalCount = count,
                Result = result
            };
        }

        /// <summary>
        /// Empties the adapter property collections on every returned row, keeping only the names
        /// of the global values and partner properties they reference.
        /// </summary>
        /// <remarks>
        /// Adapter properties hold credentials - a storage key, an OAuth secret, the password for a
        /// partner system. <c>Subscriptions/Get</c> replaces those with a sentinel before answering;
        /// this list endpoint returned them verbatim, which put every integration's secrets one
        /// request away from anyone allowed to see the list at all.
        /// <para>
        /// Emptied here rather than left out of the projection because the projection needs them:
        /// the <c>rawsubscriptionproperties</c> filter searches inside their values, in memory, over
        /// the rows this query produced. So they are loaded, used, and then dropped before the
        /// response is shaped. Nothing reads them off this endpoint - both UIs configure a
        /// subscription from <c>Subscriptions/Get</c>, and the list has never shown them.
        /// </para>
        /// <para>
        /// Emptied rather than masked because masking can only hide what an adapter declares
        /// <c>[Secure]</c>, and the external adapters declare nothing - masking here would have
        /// looked like a fix while leaving those integrations exactly as exposed.
        /// </para>
        /// <para>
        /// The references are read here, from the same properties, because the admin UI answers
        /// "used by" for value sets and partner properties from this list. When it scanned the
        /// properties itself, emptying them left every value set looking unused and safe to delete.
        /// </para>
        /// </remarks>
        private static void StripAdapterProperties(List<SubscriptionSearch> rows)
        {
            foreach (var row in rows)
            {
                row.References = StartupValuesFiller.ReferencesIn(
                    new[] { row.HandlerProperties, row.MapperProperties, row.ReceiverProperties, row.ValidatorProperties }
                        .Where(properties => properties != null)
                        .SelectMany(properties => properties)
                        .Select(property => property.Value)
                        .Concat(ReadByRule(row)));

                row.HandlerProperties = [];
                row.MapperProperties = [];
                row.ReceiverProperties = [];
                row.ValidatorProperties = [];
            }
        }

        /// <summary>What a subscription reads without a token, as the tokens it stands for: a mapping's rules, and a job's partner match.</summary>
        private static IEnumerable<string> ReadByRule(SubscriptionSearch row)
        {
            if (row.PartnerMatch != null) yield return $"{{{{partner.{row.PartnerMatch.PartnerProperty}}}}}";

            var rules = row.MapperProperties?.FirstOrDefault(p => p.Key == PartnerMappingRules.RulesKey)?.Value;
            HashSet<string> partnerKeys, globals;
            try
            {
                (partnerKeys, globals) = (PartnerMappingRules.PartnerKeysIn(rules), PartnerMappingRules.GlobalsIn(rules));
            }
            catch (SWValidationException)
            {
                // Rules that can't be read use nothing.
                yield break;
            }
            foreach (var key in partnerKeys) yield return $"{{{{partner.{key}}}}}";
            foreach (var global in globals) yield return $"{{{{globals.{global}}}}}";
        }

        /// <summary>Fills in the partners each row reads a value of. After the job's receiver is filled in, and before the properties are stripped.</summary>
        private async Task AttachReadPartners(List<SubscriptionSearch> rows)
        {
            // A mapper's and a validator's properties never get such a list.
            var reading = rows.Select(row => (Row: row, Keys: StartupValuesFiller.EveryPartnerKeysIn(
                    (row.HandlerProperties ?? []).Concat(row.ReceiverProperties ?? []).Select(p => p.Value))))
                .Where(r => r.Keys.Count > 0).ToList();
            if (reading.Count == 0) return;
            var partners = await _dbContext.Set<Partner>().AsNoTracking().OrderBy(p => p.Id).ToListAsync();
            foreach (var (row, keys) in reading)
                row.ReadPartnerIds = partners.Where(p => keys.Any(key => StartupValuesFiller.SharedValue(p, key) != null)).Select(p => p.Id).ToList();
        }

        /// <summary>Fills in each returned row's schedules.</summary>
        /// <remarks>
        /// A second query rather than part of the projection above: <c>Schedule.On</c> is a
        /// <see cref="System.TimeSpan"/> stored as ticks, and reading <c>.Days</c>/<c>.Hours</c>/
        /// <c>.Minutes</c> off it inside that joined query is what Postgres cannot translate - a
        /// date_part type mismatch. Read flat for the ids actually being returned and shaped in
        /// memory, which asks nothing of the translator, so the list can finally say when a job
        /// runs instead of leaving its schedule column blank.
        /// </remarks>
        private async Task AttachSchedules(List<SubscriptionSearch> rows)
        {
            // Then steps, and the one response link they read as for clients made before them.
            var then = await ThenSteps.OfAsync(_dbContext, rows.Select(r => r.Id).ToList());
            foreach (var row in rows)
            {
                var steps = then.GetValueOrDefault(row.Id) ?? [];
                row.Then = steps.Select(ThenSteps.ToModel).ToList();
                row.ResponseSubscriptionId = ThenSteps.PlainReplyTarget(steps);
            }

            // Only the two scheduled types have any; asking for the rest is a wasted round trip.
            var ids = rows
                .Where(r => r.Type is SubscriptionType.Receiving or SubscriptionType.Aggregation)
                .Select(r => r.Id)
                .ToList();

            if (ids.Count == 0) return;

            // A scheduled job's subscription reads as its job, as it did when the job's receiver,
            // schedules and run were its own. Filled before the properties are stripped, so the
            // references they make still count.
            var routes = (await _dbContext.Set<Domain.Gateway.Route>().AsNoTracking()
                    .Where(r => r.ScheduledJobId != null && ids.Contains(r.SubscriptionId))
                    .OrderBy(r => r.ScheduledJobId)
                    .Select(r => new { r.SubscriptionId, Job = r.ScheduledJob, r.PartnerId, r.PartnerMatch })
                    .ToListAsync())
                .ToLookup(r => r.SubscriptionId);
            var jobs = routes.ToDictionary(g => g.Key, g => g.First().Job);
            // A route that finds the partner by a value in the item runs as any partner that has one.
            var partners = routes.Any(g => g.Any(r => r.PartnerMatch != null))
                ? await _dbContext.Set<Partner>().AsNoTracking().OrderBy(p => p.Id).ToListAsync()
                : [];
            foreach (var row in rows)
            {
                row.PartnerMatch = routes[row.Id].Select(r => r.PartnerMatch).FirstOrDefault(m => m != null);
                row.JobPartnerIds = routes[row.Id]
                    .SelectMany(r => r.PartnerMatch is { } match
                        ? partners.Where(p => !string.IsNullOrWhiteSpace(PartnerMatching.Value(p, match.PartnerProperty))).Select(p => p.Id)
                        : new[] { r.PartnerId }.OfType<int>())
                    .Distinct().ToList();
            }
            foreach (var row in rows)
            {
                row.DeliveryFailures = row.ConsecutiveFailures;
                if (row.Type != SubscriptionType.Receiving || !jobs.TryGetValue(row.Id, out var job)) continue;
                row.ReceiverId = job.ReceiverId;
                row.ReceiverVersion = job.ReceiverVersion;
                row.ReceiverProperties = job.ReceiverProperties.ToKeyAndValueCollection();
                row.DataSourceId = job.DataSourceId;
                row.ReceiveOn = job.ReceiveOn;
                row.IsRunning = job.IsRunning;
                row.Inactive = job.Inactive;
                row.ConsecutiveFailures = job.ConsecutiveFailures;
                row.LastException = job.LastException;
                row.Schedules = job.Schedules.Select(x => new ScheduleView
                {
                    Backwards = x.Backwards,
                    Recurrence = x.Recurrence,
                    Days = x.On.Days,
                    Hours = x.On.Hours,
                    Minutes = x.On.Minutes
                }).ToList();
            }

            var byId = await _dbContext.Set<Subscription>().AsNoTracking()
                .Where(s => ids.Contains(s.Id))
                .Select(s => new { s.Id, Schedules = s.Schedules.ToList() })
                .ToDictionaryAsync(x => x.Id, x => x.Schedules);

            foreach (var row in rows)
            {
                if (row.Type == SubscriptionType.Receiving && jobs.ContainsKey(row.Id)) continue;
                if (!byId.TryGetValue(row.Id, out var schedules)) continue;

                row.Schedules = schedules.Select(s => new ScheduleView
                {
                    Backwards = s.Backwards,
                    Recurrence = s.Recurrence,
                    Days = s.On.Days,
                    Hours = s.On.Hours,
                    Minutes = s.On.Minutes
                }).ToList();
            }
        }

        private async Task<SearchyResponse<SubscriptionSearch>> SearchWithEdgeCases(
            IQueryable<SubscriptionSearch> query, IEnumerable<SearchyFilter> edgeCaseFilters,
            SearchyRequest searchyRequest)
        {
            var data = await query.Search(searchyRequest.Conditions, searchyRequest.Sorts).ToListAsync();

            foreach (var edgeCaseFilter in edgeCaseFilters)
            {
                var searchTerm = edgeCaseFilter.ValueString.ToLower();

                if (edgeCaseFilter.Field.ToLower() == "rawsubscriptionproperties")
                {
                    var matched = new List<SubscriptionSearch>();
                    foreach (var row in data)
                        if (await AnyVisiblePropertyContains(row, searchTerm))
                            matched.Add(row);
                    data = matched;
                    continue;
                }

                data = edgeCaseFilter.Field.ToLower() switch
                {
                    "rawfiltersproperties" => data.Where(i =>
                            i.DocumentFilter.Any(p => p.Value.ToLower().Contains(searchTerm)) ||
                            (i.MatchExpression?.ToString()?.Contains(searchTerm) ?? false))
                        .ToList(),
                    "name" => data.Where(i => i.Name.ToLower().Contains(searchTerm))
                        .ToList(),
                    _ => data
                };
            }

            // Only the page being returned, same as the normal path - the edge-case filters run
            // over the whole set in memory, and shaping schedules for all of it would be waste.
            var page = data.Skip(searchyRequest.PageSize * searchyRequest.PageIndex)
                .Take(searchyRequest.PageSize).ToList();
            await AttachSchedules(page);
            await AttachReadPartners(page);
            StripAdapterProperties(page);

            return new SearchyResponse<SubscriptionSearch>
            {
                TotalCount = data.Count,
                Result = page
            };
        }


        /// <summary>
        /// Matches only what <c>Subscriptions/Get</c> would show. Matching the stored values let a
        /// viewer recover a masked secret one character at a time: search "a", "ab", "abc" and
        /// watch which subscriptions stay in the result.
        /// </summary>
        private async Task<bool> AnyVisiblePropertyContains(SubscriptionSearch row, string searchTerm)
        {
            var bags = new (string AdapterId, ICollection<KeyAndValue> Properties)[]
            {
                (row.HandlerId, row.HandlerProperties),
                (row.ReceiverId, row.ReceiverProperties),
                (row.MapperId, row.MapperProperties),
                (row.ValidatorId, row.ValidatorProperties),
            };

            foreach (var (adapterId, properties) in bags)
            {
                if (properties is null || properties.Count == 0) continue;

                var stored = properties
                    .Where(p => p.Key is not null)
                    .GroupBy(p => p.Key)
                    .ToDictionary(g => g.Key, g => g.Last().Value);
                var visible = await _secrets.Mask(adapterId, stored);

                if (visible.Values.Any(v => v is not null && v != AdapterSecretProperties.Sentinel &&
                                            v.ToLower().Contains(searchTerm)))
                    return true;
            }

            return false;
        }

        private ICollection<SearchyFilter> HandleSearchyEdgeCases(ICollection<SearchyCondition> filters)
        {
            var list = new List<SearchyFilter>();
            if (filters is null || filters.Count == 0)
                return list;

            var edgeCaseFilters = filters?.SelectMany(i => i.Filters)
                .Where(i => _edgeCaseProperties.Contains(i.Field.ToLower())).ToList();

            list.AddRange(edgeCaseFilters);
            foreach (var con in filters)
            {
                foreach (var edgeCase in edgeCaseFilters)
                {
                    con.Filters.Remove(edgeCase);
                }
            }

            return list;
        }
    }
}