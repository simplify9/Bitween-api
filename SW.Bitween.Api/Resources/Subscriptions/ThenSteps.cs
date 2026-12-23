using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Model;
using SW.PrimitiveTypes;

namespace SW.Bitween.Resources.Subscriptions;

/// <summary>
/// A subscription's Then steps: what runs after it delivers. Stored as <see cref="Route"/> rows that
/// start from the subscription, read and saved through the subscription itself, so its versions
/// keep them and a restore brings them back.
/// <para>
/// <see cref="SubscriptionConfiguration.ResponseSubscriptionId"/> still works, for every client
/// written before Then steps: it is the one step that hands on the reply, every time, as the
/// delivery's partner. See <see cref="Wanted"/>.
/// </para>
/// </summary>
internal static class ThenSteps
{
    /// <summary>The Then steps of each of these subscriptions, oldest first, with the subscriptions they run.</summary>
    public static async Task<Dictionary<int, List<Route>>> OfAsync(BitweenDbContext dbContext, ICollection<int> subscriptionIds)
    {
        if (subscriptionIds.Count == 0) return new();
        return (await dbContext.Set<Route>().AsNoTracking().Include(r => r.Subscription)
                .Where(r => r.AfterSubscriptionId != null && subscriptionIds.Contains(r.AfterSubscriptionId.Value))
                .OrderBy(r => r.Id)
                .ToListAsync())
            .GroupBy(r => r.AfterSubscriptionId!.Value)
            .ToDictionary(g => g.Key, g => g.ToList());
    }

    public static async Task<List<Route>> OfAsync(BitweenDbContext dbContext, int subscriptionId) =>
        (await OfAsync(dbContext, [subscriptionId])).GetValueOrDefault(subscriptionId) ?? [];

    /// <summary>What <see cref="SubscriptionConfiguration.ResponseSubscriptionId"/> reads as: the target of a single plain reply step.</summary>
    public static int? PlainReplyTarget(IReadOnlyCollection<Route> steps) =>
        steps is { Count: 1 } && steps.First().IsPlainReply ? steps.First().SubscriptionId : null;

    public static ThenStep ToModel(Route route) => new()
    {
        Id = route.Id,
        Name = route.Name,
        SubscriptionId = route.SubscriptionId,
        SubscriptionName = route.Subscription?.Name,
        PassOn = route.PassOn,
        MatchExpression = route.MatchExpression,
        PartnerId = route.PartnerId,
        Fallback = route.Fallback,
    };

    /// <summary>
    /// The steps a save asks for, or null when it leaves them as they are.
    /// </summary>
    /// <remarks>
    /// <para>
    /// <see cref="SubscriptionConfiguration.Then"/> sent, it is the list. When it differs from the
    /// steps there are, it replaces them, whatever link is sent beside it: a client that edits the
    /// steps sends back the link it read. When it is the steps there are, a response link other than
    /// the one they read as replaces that one plain step: a client that reads a subscription, changes
    /// the link and sends it all back. A link left out beside them changes nothing, so a client that
    /// sends only the steps keeps them.
    /// </para>
    /// <para>
    /// <see cref="SubscriptionConfiguration.Then"/> left out, the save is read the way it was before
    /// Then steps: the link is the one plain step, and null removes it. On a subscription with other
    /// steps - which reads as none - older clients send none and change nothing; only naming one there
    /// is refused, since it can't say which step it means.
    /// </para>
    /// </remarks>
    private static List<ThenStep> Wanted(SubscriptionConfiguration model, IReadOnlyCollection<Route> existing)
    {
        if (model.Then != null)
        {
            if (model.NewResponseSubscription != null)
                throw new SWValidationException(ResponseRoutingValidation.Code,
                    "Define the new response subscription on its Then step, not beside the steps.");
            // Changed steps win over the link sent beside them: it is the one the client read.
            if (!Same(model.Then, existing)) return model.Then;
            if (model.ResponseSubscriptionId == null) return null;
        }

        var current = PlainReplyTarget(existing);
        if (model.NewResponseSubscription != null)
        {
            if (model.ResponseSubscriptionId != null)
                throw new SWValidationException(ResponseRoutingValidation.Code,
                    "Hand the response to an existing response subscription or to a new one, not both.");
        }
        else if (model.ResponseSubscriptionId == current)
            return null;

        if (existing.Count > 1 || (existing.Count == 1 && current == null))
            throw new SWValidationException(ResponseRoutingValidation.Code,
                "This subscription has Then steps other than a single response subscription. Change them as Then steps.");

        if (model.NewResponseSubscription != null)
            return [new ThenStep { NewSubscription = model.NewResponseSubscription }];
        return model.ResponseSubscriptionId == null ? [] : [new ThenStep { SubscriptionId = model.ResponseSubscriptionId.Value }];
    }

    /// <summary>Whether the steps sent are the ones there are, ids and names of targets aside.</summary>
    private static bool Same(List<ThenStep> sent, IReadOnlyCollection<Route> existing) =>
        sent.Count == existing.Count && sent.Zip(existing).All(p =>
            p.First is { NewSubscription: null } step
            && step.SubscriptionId == p.Second.SubscriptionId
            && step.PassOn == p.Second.PassOn
            && step.PartnerId == p.Second.PartnerId
            && step.Fallback == p.Second.Fallback
            && (string.IsNullOrWhiteSpace(step.Name) ? null : step.Name.Trim()) == p.Second.Name
            && Condition(step.MatchExpression) == Condition(p.Second.MatchExpression));

    private static string Condition(IPropertyMatchSpecification spec) =>
        spec == null ? null : MatchSpecValueConverter.SerializeMatchSpec(spec);

    /// <summary>
    /// Checks the steps sent as <see cref="SubscriptionConfiguration.Then"/>, returning what is wrong,
    /// or null. A response link sent the older way is checked where it always was.
    /// </summary>
    /// <param name="selfId">The subscription being saved; null while it is being created.</param>
    /// <param name="documentId">Its information type: the type of the file a step passes on as the original.</param>
    public static async Task<string> Check(BitweenDbContext dbContext, SubscriptionConfiguration model,
        int? selfId, int documentId, bool recreatingProd = false)
    {
        if (model.Then == null) return null;
        if (model.NewResponseSubscription != null)
            return "Define the new response subscription on its Then step, not beside the steps.";

        var kept = selfId == null
            ? []
            : await dbContext.Set<Route>().AsNoTracking().Where(r => r.AfterSubscriptionId == selfId)
                .Select(r => r.SubscriptionId).ToListAsync();

        if (model.Then.Count(s => s?.Fallback == true) > 1)
            return "Only one Then step can be the fallback.";

        foreach (var step in model.Then)
        {
            if (step == null) return "A Then step is empty.";
            if (step.NewSubscription == null && step.SubscriptionId <= 0)
                return "Pick the response subscription each Then step runs.";
            if (step.Name?.Trim().Length > ThenStep.NameMaxLength)
                return $"A Then step's name can be at most {ThenStep.NameMaxLength} characters.";
            if (step.PartnerId is { } partnerId && !await dbContext.Set<Partner>().AnyAsync(p => p.Id == partnerId))
                return $"Partner {partnerId} was not found.";
            if (step.Fallback && step.MatchExpression != null)
                return "A fallback Then step runs when no other step's condition matched, so it has no condition of its own.";

            int targetDocument;
            if (step.NewSubscription != null)
            {
                targetDocument = step.NewSubscription.DocumentId;
                // Its own steps are checked when it is created, before it has an id to find a loop by.
                if (selfId != null && await NewLeadsBackTo(dbContext, step.NewSubscription, selfId.Value))
                    return "That would hand the response round in a loop: the chain from that response " +
                           "subscription leads back to this one.";
            }
            else
            {
                // A step the subscription already has is left alone, as a response link always was.
                var failure = await ResponseRoutingValidation.CheckDestination(dbContext, step.SubscriptionId, selfId,
                    kept.Contains(step.SubscriptionId) ? step.SubscriptionId : null, recreatingProd);
                if (failure != null) return failure;
                targetDocument = await dbContext.Set<Subscription>().Where(s => s.Id == step.SubscriptionId)
                    .Select(s => s.DocumentId).SingleOrDefaultAsync();
            }

            if (step.PassOn == ThenPassOn.Original && targetDocument != documentId)
                return "A Then step that passes on the original file runs a subscription of the same information type as this one.";
        }

        return null;
    }

    /// <summary>Whether a subscription defined in the save, through its own steps, ever runs <paramref name="self"/> again.</summary>
    private static async Task<bool> NewLeadsBackTo(BitweenDbContext dbContext, SubscriptionConfiguration created, int self)
    {
        var targets = (created.Then ?? []).Where(t => t != null).ToList();
        foreach (var step in targets)
            if (step.NewSubscription != null
                    ? await NewLeadsBackTo(dbContext, step.NewSubscription, self)
                    : await ResponseRoutingValidation.LeadsBackTo(dbContext, step.SubscriptionId, self))
                return true;
        return created.ResponseSubscriptionId is { } legacy && await ResponseRoutingValidation.LeadsBackTo(dbContext, legacy, self);
    }

    /// <summary>
    /// Brings the subscription's steps to what the save asks for. Not saved: the caller's one save
    /// writes them with the subscription, and a new response subscription a step defines before both.
    /// </summary>
    public static async Task Apply(BitweenDbContext dbContext, AdapterRequirements adapterRequirements,
        Subscription entity, SubscriptionConfiguration model)
    {
        var existing = entity.Id == 0
            ? []
            : await dbContext.Set<Route>().Where(r => r.AfterSubscriptionId == entity.Id).OrderBy(r => r.Id).ToListAsync();
        var wanted = Wanted(model, existing);
        if (wanted == null) return;

        // A step naming one of the rows keeps it; the others take the rows left in order, so a step
        // changed in place keeps its id and history.
        // Each row once: two steps sent with the same id are two steps, not one.
        var taken = new HashSet<Route>();
        var claimed = wanted.Select(s => s.Id is { } id && existing.FirstOrDefault(r => r.Id == id) is { } row && taken.Add(row) ? row : null).ToList();
        var left = new Queue<Route>(existing.Where(r => !taken.Contains(r)));
        for (var i = 0; i < wanted.Count; i++)
        {
            var step = wanted[i];
            var route = claimed[i] ?? (left.Count > 0 ? left.Dequeue() : null);
            if (route == null)
            {
                route = new Route { AfterSubscription = entity };
                dbContext.Add(route);
            }

            route.Name = string.IsNullOrWhiteSpace(step.Name) ? null : step.Name.Trim();
            route.PassOn = step.PassOn;
            route.MatchExpression = step.MatchExpression;
            route.PartnerId = step.PartnerId;
            route.Fallback = step.Fallback;
            if (step.NewSubscription != null)
                // Staged, not saved: EF inserts it first and fills the step's SubscriptionId from it on
                // the caller's one save, so a step running one that was never committed can't happen.
                route.Subscription = await InlineIntegration.Stage(dbContext, adapterRequirements,
                    step.NewSubscription, step.NewSubscription.DocumentId, SubscriptionType.Response);
            else
            {
                route.Subscription = null;
                route.SubscriptionId = step.SubscriptionId;
            }
        }

        dbContext.RemoveRange(left);
    }
}
