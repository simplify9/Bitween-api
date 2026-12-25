using System;
using System.Reflection;
using FluentValidation;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using SW.Bitween.Model;

namespace SW.Bitween.UnitTests;

[TestClass]
public class WorkGroupValidationTests
{
    private static IValidator<CreateWorkGroupModel> Validator() => (IValidator<CreateWorkGroupModel>)Activator.CreateInstance(
        typeof(Resources.WorkGroups.Create).GetNestedType("Validate", BindingFlags.NonPublic)!)!;

    [TestMethod]
    public void A_group_without_a_bus_message_name_is_refused()
    {
        var result = Validator().Validate(new CreateWorkGroupModel { Name = "x" });

        Assert.IsFalse(result.IsValid);
    }

    [TestMethod]
    public void An_empty_bus_message_name_is_still_taken()
    {
        var result = Validator().Validate(new CreateWorkGroupModel { Name = "x", BusMessageName = "" });

        Assert.IsTrue(result.IsValid);
    }
}
