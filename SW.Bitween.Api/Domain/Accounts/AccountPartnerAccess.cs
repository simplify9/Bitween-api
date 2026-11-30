namespace SW.Bitween.Domain.Accounts;

/// <summary>
/// Another partner a partner's person also works for, with the role they hold there: one person
/// mapping for DHL Saudi Arabia and DHL UAE, say. Their own partner and role stay on the account;
/// these are the others, which only our team adds. In the portal they work as one partner at a time.
/// </summary>
public class AccountPartnerAccess
{
    private AccountPartnerAccess()
    {
    }

    public AccountPartnerAccess(int accountId, int partnerId, int roleId)
    {
        AccountId = accountId;
        PartnerId = partnerId;
        RoleId = roleId;
    }

    public int AccountId { get; private set; }
    public int PartnerId { get; private set; }
    public int RoleId { get; private set; }

    public void SetRole(int roleId) => RoleId = roleId;
}
