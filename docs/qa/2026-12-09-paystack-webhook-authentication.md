# Paystack merchant webhook authentication — implementation checkpoint
The provider's current documentation supports timestamped Paystack-Signature with separate TEST/LIVE signing secrets, 300-second age tolerance, rotation and a deprecated legacy X-Paystack-Signature. Source: https://paystack.com/docs/v2/developer-tools/integration/webhooks (checked 2026-12-09).

This PR provides a bounded raw-byte HMAC verification module, explicit legacy mode without downgrade, optional encrypted merchant webhook secret field and charge hint projection. It does not register a public callback, acknowledge deliveries, start checkout, or post money.

Remaining: resolve the original attempt and credential revision without trusting webhook tenant metadata; add a durable deduplicated inbox and bounded rate-limited route using raw body; bind merchant/environment and secret rotation history; independently verify original transaction; atomically settle sale/payment/stock/cashbook; handle late events and refunds; test actual provider TEST accounts before any LIVE approval. A signed charge hint is not proof that a particular TradeOS sale matches.
