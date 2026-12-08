# Native POS bar-tab pilot — acceptance, not production approval

This follow-up adds native online full-credit checkout to the existing canonical sale route. No SQL change and no new payment provider. The pilot must use an isolated, authorized drinking-spot business and synthetic customers.

## Operator workflow

1. Sign in as owner/admin/manager, open the intended branch and Standard POS, add products.
2. Open the intended customer's credit tab in the web tab workspace, then refresh native open tabs. Check the tab label and customer reference. Review the current customer-specific quote.
3. Choose Add to tab, confirm credit. No cash or MoMo receipt is created; the outstanding obligation increases by the canonical sale total. Inventory moves once.
4. If the response is lost, keep the original saved mutation. Use Sync on the original device and actor; never repeat the sale. Verify the sale and tab balance in server history before releasing another order.
5. A rejected tab sale is preserved for authorized support. Automatic new-ID retry is forbidden because the customer, tab and reviewed price may no longer be valid. The current held-receipt evidence screen is read-only; there is no safe discard or replacement authority in this change.

## Required device observations

- Native customer-tab selection, search, customer quote, exact sale and tab balance; no receipt of money.
- Two different customers and branches, closed tab, price change, insufficient credit, unauthorized staff and offline checkout; each invalid submission fails without a second posting.
- Original app process killed/restarted after submission and after server commit before response; same device and actor sync the original mutation.
- Wrong or missing tab ID, sale ID or total in response retains original queue evidence. No fresh-ID retry for rejected tab sale.
- Confirm cash and Quick Serve unchanged; restricted attendant cannot select credit.
- Record app build hash, device/OS, synthetic sale and receipt IDs, observed results and independent tester. Do not use customer PII, real funds or live provider credentials.

The existing runtime release #494 is qualified separately. This follow-up #495 requires fresh CI and Android/iOS real device acceptance. Existing preview packages do not include this change.
