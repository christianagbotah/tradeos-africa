# Christmas storefront acceptance — synthetic QA

Exact runtime under review: 61fea9c28ebc99e373705ad26985be91e24d7cb3. This review-only branch changes the hosted test workflow, not application code or migrations.

The new browser test starts with a newly registered merchant and its stocked item. It exercises owner publication consent, exact selected catalog unit, pending visibility, synthetic platform reviewer approval through authenticated API, anonymous browser search and price display, scoped public response, then owner pause. The stock count must remain unchanged. The independent reviewer is fictional and exists only in the hosted disposable database. This is not real merchant UAT or release approval.

Real pilot steps: owner creates and prices stock in Catalog, opens Online storefront, provides a shop name/community and optional safe public pickup area, selects only items intended for public display and submits for review. Platform operator independently reviews the exact revision and approves it. Customer searches Near me by shop or product. Owner can pause immediately. Price changes require renewed publication review. No live electronic provider activation, customer funds or private locations in test evidence.
