using Microsoft.VisualStudio.TestTools.UnitTesting;
using SW.Bitween.Domain;
using SW.Bitween.Domain.Gateway;
using SW.Bitween.Model;
using SW.PrimitiveTypes;

namespace SW.Bitween.UnitTests;

/// <summary>
/// How a sync call is answered, from four levels: the partner on this gateway, the partner, the
/// gateway, then Settings. The most specific level that sets a value wins; an empty one follows above.
/// </summary>
[TestClass]
public class SyncAnswerLevelsTests
{
    static BitweenOptions Settings(SyncErrorDetail detail = SyncErrorDetail.None, int wait = 300) =>
        new() { SyncErrorDetail = detail, MaxResponseWaitSeconds = wait };

    [TestMethod]
    public void With_no_level_setting_anything_Settings_decide()
    {
        var answers = SyncAnswerLevels.Resolve(Settings(SyncErrorDetail.DestinationAnswer, 200),
            new ApiGateway(), new Partner("p"), new ApiGatewayPartner());

        Assert.AreEqual((SyncErrorDetail.DestinationAnswer, 200), answers);
    }

    [TestMethod]
    public void Each_level_overrides_the_ones_above_it_even_to_say_less()
    {
        var gateway = new ApiGateway { ErrorDetail = SyncErrorDetail.DestinationAnswer, LongestSyncWaitSeconds = 60 };
        var partner = new Partner("p");
        var attachment = new ApiGatewayPartner();

        Assert.AreEqual((SyncErrorDetail.DestinationAnswer, 60), SyncAnswerLevels.Resolve(Settings(), gateway, partner, attachment));

        // The partner, on every gateway, over the gateway: "not included" is a value, not "not set".
        partner.ErrorDetail = SyncErrorDetail.None;
        partner.LongestSyncWaitSeconds = 30;
        Assert.AreEqual((SyncErrorDetail.None, 30), SyncAnswerLevels.Resolve(Settings(), gateway, partner, attachment));

        // The partner on this one gateway, over the partner - and it may wait longer than Settings allow.
        attachment.ErrorDetail = SyncErrorDetail.FullMessage;
        attachment.LongestSyncWaitSeconds = 600;
        Assert.AreEqual((SyncErrorDetail.FullMessage, 600), SyncAnswerLevels.Resolve(Settings(), gateway, partner, attachment));
    }

    [TestMethod]
    public void The_two_values_follow_their_levels_on_their_own()
    {
        var gateway = new ApiGateway { LongestSyncWaitSeconds = 45 };
        var partner = new Partner("p") { ErrorDetail = SyncErrorDetail.FullMessage };

        Assert.AreEqual((SyncErrorDetail.FullMessage, 45), SyncAnswerLevels.Resolve(Settings(), gateway, partner, new ApiGatewayPartner()));
    }

    [TestMethod]
    public void A_save_replaces_both_values_and_one_that_leaves_them_out_keeps_them()
    {
        var partner = new Partner("p") { ErrorDetail = SyncErrorDetail.FullMessage, LongestSyncWaitSeconds = 30 };

        SyncAnswerLevels.Apply(partner, null);
        Assert.AreEqual(SyncErrorDetail.FullMessage, partner.ErrorDetail);
        Assert.AreEqual(30, partner.LongestSyncWaitSeconds);

        // Emptied: both follow the gateway again.
        SyncAnswerLevels.Apply(partner, new SyncAnswerSettings());
        Assert.IsNull(partner.ErrorDetail);
        Assert.IsNull(partner.LongestSyncWaitSeconds);
    }

    [TestMethod]
    public void A_wait_outside_1_to_900_seconds_is_refused()
    {
        var gateway = new ApiGateway();
        foreach (var seconds in new[] { 0, -5, 901 })
            Assert.ThrowsException<SWValidationException>(() =>
                SyncAnswerLevels.Apply(gateway, new SyncAnswerSettings { LongestWaitSeconds = seconds }));

        SyncAnswerLevels.Apply(gateway, new SyncAnswerSettings { LongestWaitSeconds = 900 });
        Assert.AreEqual(900, gateway.LongestSyncWaitSeconds);
    }

    [TestMethod]
    public void An_error_detail_that_is_not_one_of_the_three_is_refused()
    {
        Assert.ThrowsException<SWValidationException>(() =>
            SyncAnswerLevels.Apply(new ApiGateway(), new SyncAnswerSettings { ErrorDetail = (SyncErrorDetail)7 }));
    }
}
