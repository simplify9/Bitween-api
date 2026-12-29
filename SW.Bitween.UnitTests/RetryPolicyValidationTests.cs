using System;
using System.Reflection;
using FluentValidation;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using SW.Bitween.Model;

namespace SW.Bitween.UnitTests;

[TestClass]
public class RetryPolicyValidationTests
{
    private static IValidator<T> Validator<T>(Type handler) =>
        (IValidator<T>)Activator.CreateInstance(handler.GetNestedType("Validate", BindingFlags.NonPublic)!)!;

    private static IValidator<RetryPolicyCreate> Validator() => Validator<RetryPolicyCreate>(typeof(Resources.RetryPolicies.Create));

    [TestMethod]
    public void A_name_of_only_spaces_is_refused()
    {
        Assert.IsFalse(Validator().Validate(new RetryPolicyCreate { Name = "   " }).IsValid);
    }

    [TestMethod]
    public void A_named_policy_is_taken()
    {
        Assert.IsTrue(Validator().Validate(new RetryPolicyCreate { Name = "Timeouts" }).IsValid);
    }

    [TestMethod]
    public void Renaming_one_to_only_spaces_is_refused()
    {
        var validator = Validator<RetryPolicyUpdate>(typeof(Resources.RetryPolicies.Update));
        Assert.IsFalse(validator.Validate(new RetryPolicyUpdate { Name = "   " }).IsValid);
        Assert.IsTrue(validator.Validate(new RetryPolicyUpdate { Name = "Timeouts" }).IsValid);
    }
}
