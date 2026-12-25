using System;
using System.Reflection;
using FluentValidation;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using SW.Bitween.Model;

namespace SW.Bitween.UnitTests;

[TestClass]
public class RetryPolicyValidationTests
{
    private static IValidator<RetryPolicyCreate> Validator() => (IValidator<RetryPolicyCreate>)Activator.CreateInstance(
        typeof(Resources.RetryPolicies.Create).GetNestedType("Validate", BindingFlags.NonPublic)!)!;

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
}
