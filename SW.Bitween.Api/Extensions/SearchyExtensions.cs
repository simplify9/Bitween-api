using System;
using System.Linq;
using System.Linq.Expressions;
using SW.PrimitiveTypes;

namespace SW.Bitween;

public static class SearchyExtensions
{
    public static void DatesToUtc(this SearchyRequest searchyRequest)
    {
        foreach (var filter in searchyRequest.Conditions.SelectMany(i => i.Filters).Where(i => i.Value != null))
        {
            if (DateTime.TryParse(filter.Value.ToString(), out var dateTime))
            {
                filter.ValueDateTime = dateTime.ToUniversalTime();
            }
        }
    }

    /// <summary>
    /// Applies a "Name contains" filter ignoring case, and takes it out of the request. Searchy's own
    /// is case-sensitive on PostgreSQL, so "cedar shop" found nothing named "Cedar Shop".
    /// </summary>
    public static IQueryable<T> WhereNameContains<T>(this IQueryable<T> query, SearchyRequest searchyRequest,
        Expression<Func<T, string>> name)
    {
        // Several conditions are alternatives, and taking a filter out of one would change the others.
        if (searchyRequest.Conditions.Count != 1) return query;

        var condition = searchyRequest.Conditions.First();
        foreach (var filter in condition.Filters.Where(f => f.Rule == SearchyRule.Contains && f.Value is string &&
                     string.Equals(f.Field, "Name", StringComparison.OrdinalIgnoreCase)).ToList())
        {
            var value = filter.ValueString.ToLower();
            Expression<Func<string, bool>> contains = text => text.ToLower().Contains(value);
            query = query.Where(Expression.Lambda<Func<T, bool>>(
                new Replace(contains.Parameters[0], name.Body).Visit(contains.Body), name.Parameters));
            condition.Filters.Remove(filter);
        }

        if (condition.Filters.Count == 0) searchyRequest.Conditions.Remove(condition);
        return query;
    }

    private sealed class Replace(Expression from, Expression to) : ExpressionVisitor
    {
        public override Expression Visit(Expression node) => node == from ? to : base.Visit(node);
    }
}
