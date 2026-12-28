# 3. Preventing duplicate Google Ads conversions

Google's Data Manager API treats a second event with the same `transactionId` as an adjustment to the first,
not as an error. Its transaction ID alone would therefore let an accidental repeat change a recorded conversion.

- `ConversionEvent` has a unique key on lead and milestone. A second Qualified event cannot be created.
- Milestone dates on the lead are set once and never cleared, so moving backward and returning raises nothing.
- The transaction ID is derived from the lead and milestone, so a retry after a lost response reuses it.
- A lead that jumps straight to Closed Won does not get a Qualified conversion, because it never qualified.
