# Direct MoMo and bulk-unit merchant browser qualification

Review-only continuation of #498 / #496. Runs on isolated synthetic database at 390 and 1280 widths. Merchant explicitly attests a fictional direct wallet receipt; tender switch must clear confirmation; no provider checkout. One bottle sold from two crates (four bottles each) leaves 1.75 crates. Checks canonical completed sale, payment, daily revenue/count, idempotent replay and verified receipt. No live money, provider activation, schema changes or actual merchant sign-off. Hosted execution pending. Frozen runtime unchanged.
