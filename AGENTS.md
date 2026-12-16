# Architecture rules

- Keep checkout recovery account-scoped in local storage and show it only after a successful subscription check confirms no subscription on return; this avoids offering recovery to subscribers without adding marketing emails or changing billing.
- Use existing checkout plans for recovery offers; this preserves the configured prices and trial rules without introducing unapproved discounts.- Write to referrals, family shares, 2FA backup codes and trusted devices only from backend functions, never from the browser; client-writable rows there let users forge discounts or access.
- Gate financial tables on the database-side two-step check and keep "remember this device" registered on the backend; a browser-only check can be skipped with just the password.
- Load cloud data only after the two-step check passes and never save while it is pending; saving replaces all rows, so an empty locked load would wipe the account.
