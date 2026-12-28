# Flight search and price history

Research and implementation proposal · 27 December 2026

**Start with one real three-city search before building the UI.** The main
uncertainty is whether an airline distributor will allow a personal tracker
that makes no bookings to collect and retain quotes. The existing Deno worker,
Postgres scheduling and React app can handle the rest.

| Decision | Proposed first release |
| --- | --- |
| Sources | TAP via approved NDC access and Google Flights via a third-party API, independently switchable |
| Trips | Fixed dates, one-way, return and ordered multi-city including open jaws. Start with up to four requested legs for TAP |
| History | Two collections a day for the complete itinerary |
| Schedule | 10:00 and 20:00 in `America/Sao_Paulo`, with the existing worker |
| Defaults | Brazil point of sale, BRL, one adult, economy. Make passenger count and cabin explicit |
| Later | Hotels, flexible date grids, email alerts, booking and payment |

## What the providers support

### TAP Air Portugal

The [Brazilian booking form](https://www.flytap.com/pt-br) offers Multi-city.
The [consumer FAQ](https://www.flytap.com/pt-br/ajuda/perguntas-frequentes)
describes up to six segments. TAP's [Brazilian terms of use](https://www.flytap.com/pt-br/informacoes-legais/termos-e-condicoes)
prohibit automated collection. Its [robots file](https://www.flytap.com/robots.txt)
also lists search and API paths. Exclude website automation and private booking endpoints.

Use TAP's airline distribution API, called New Distribution Capability (NDC).
[AirShopping](https://ndc.tapairportugal.com/docs/api/airshopping) documents
XML requests for 1–9 passengers. Its itinerary mode (ITI) supports open jaws
and up to **four bounds**. A bound is a requested origin–destination journey
and can include connections. Use the approved channel's limit in both the
form and worker. Send all legs together. [OfferPrice](https://ndc.tapairportugal.com/docs/api/offerprice)
can price a selected offer and requires the selected offer items together.
Only add that call if the channel requires it to obtain a comparable total.

[Brazil is a supported market](https://ndc.tapairportugal.com/faqs/faq-general-questions).
[Direct connections are individually reviewed](https://ndc.tapairportugal.com/faqs/faq-channels-connections),
and TAP directs non-IATA sellers to its [helpdesk](https://tapndcsupport.atlassian.net/servicedesk/customer/portals).
TAP [monitors searches per booking](https://ndc.tapairportugal.com/faqs/faq-content)
and asks sellers expecting over 8,000 per booking to contact it. Zero bookings
make that ratio undefined. Disclose the intended use up front.

Try TAP directly and check [TAP-listed aggregators](https://ndc.tapairportugal.com/connections)
such as [Wooba in Brazil](https://www.wooba.com.br/post/20-anos-de-inovacao-como-o-wooba-transformou-o-mercado-de-turismo-no-brasil).
Obtain the actual commercial terms, test credentials, market coverage and
supported trip types before choosing one. An aggregator may expose its own
schema. Direct NDC access, costs and permission to archive fares remain unverified.

### Google Flights

[Google's developer portal](https://developers.google.com/travel/flights)
describes onboarding airlines and travel agencies. I found no public Google
API for reading retail search results. [Price tracking](https://support.google.com/travel/answer/6235879?hl=en&co=GENIE.Platform%3DDesktop)
emails depend on price changes and cannot supply two fixed samples a day.
[Google's crawler rules](https://www.google.com/robots.txt) exclude
`/travel/flights/search`, `/travel/flights/s/` and booking paths.
[Google's terms](https://policies.google.com/terms?hl=pt-BR&gl=BR) address automated
access contrary to those rules. Exclude direct crawling.

For a pilot, evaluate [SerpApi's Google Flights API](https://serpapi.com/google-flights-api).
It is an independent scraper service. Its API key gives access to SerpApi.
It does not establish authorization from Google. Review [the vendor terms](https://serpapi.com/legal)
and confirm the intended collection, display and retention are permitted before
enabling this source. Leave it disabled if the terms are unsuitable.

- Set the country, language, currency, cabin and passengers explicitly.
  Parse both recommended and other results. Preserve the actual currency and precision.
- Use `type=2` for one-way, `1` for return, `3` with `multi_city_json` for
  multi-city. Follow `departure_token` to select each next leg. For the pilot,
  follow one matching path per search. Label results as sampled. A first-page
  outbound price alone cannot establish the price of a specific complete trip.
- Use `selected_flights_json` to test tracking known flight numbers for one-way
  and return trips. It cannot be combined with multi-city. Match all segments
  after retrieval. Evaluate `deep_search` against [browser results](https://serpapi.com/blog/how-to-scrape-google-flights/)
  if coverage differs. Record cache age when supplied.
- If TAP access is delayed, `include_airlines=TP` can narrow Google results.
  Check marketing and operating carriers and display **Google Flights · TAP**.
  This is one source. It cannot count as independent TAP coverage or guarantee
  that TAP is the seller.

### Alternatives checked

| Option | Decision |
| --- | --- |
| [SearchApi](https://www.searchapi.io/docs/google-flights-api) | Another third-party Google Flights interface with multi-city selection. [Developer pricing](https://www.searchapi.io/pricing) starts at USD 40 for 10,000 searches monthly. Consider if volume grows. The same permission checks apply. |
| [Duffel](https://duffel.com/flights/airlines/tap-air-portugal) | Lists TAP via Travelport. Its [services agreement](https://duffel.com/services-agreement) restricts metasearch and ties combined-source use to booking. Exclude under standard terms. |
| [Amadeus](https://developers.amadeus.com/) | The developer portal says its self-service offering was decommissioned. Enterprise onboarding would need separate evaluation. |
| [FlightAPI](https://www.flightapi.io/documentation/multi-trip-api/) | Advertises multi-city on [Plus at USD 199/month](https://www.flightapi.io/pricing/). Neither requested source is guaranteed. |

### Request budget

[SerpApi lists](https://serpapi.com/pricing) 250 searches/month free, 1,000 for
USD 25 or 5,000 for USD 75. Successful empty searches count. Cached responses
are free. Estimate with 62 runs in a 31-day month, no cache hits, one saved
search and one selection path. Each additional branch or repricing call costs extra.

| Google workload | Requests per run | Monthly searches |
| --- | ---: | ---: |
| One-way only | 1 | 62 |
| Return with one chosen outbound | 2 | 124 |
| Three-leg ticket | 3 | 186 |
| Four-leg ticket | 4 | 248 |

One three-leg search uses up to 186 searches per month at this cadence.
Enforce per-provider monthly and per-run caps before each request,
including retries and manual work. Deduplicate identical queries within a run.
Report budget exhaustion and never upgrade a plan automatically.

## What the itinerary price covers

Consider **BSB → LIS, LIS → FCO, FCO → BSB** on three chosen dates. The last
journey could fly via LIS. That makes three requested legs and four flown
segments. Save the itinerary price and its actual segment sequence. If the
exact service is missing, show a gap for it. Display **lowest observed**
separately from the price of the selected service.

Record a sample on every successful run, including unchanged prices. Group by
search revision, provider/channel, price scope, currency, passenger mix, cabin,
fare family, baggage and tax basis. Distinguish unknown inclusions. For flight
identity use the ordered airports, local service dates, marketing carriers and
flight numbers, preserving operating carriers, actual times, offsets and
schedule changes. Disambiguate repeated services by departure time. Exclude
price, short-lived offer IDs and booking tokens from the key. Preserve provider
precision in integer minor units and the ISO currency. Never combine currencies.

## Implementation sequence

### 1. Prove data access and price meaning

Ask each candidate about automated twice-daily monitoring without sales,
Brazilian point of sale, BRL and taxes, historical retention and deletion,
rate limits, charges, permitted links and sandbox access. Request a sample
response covering a connection and a multi-city ticket. No credentials or paid
searches were used in this research.

Run a small approved test for a one-way BSB → LIS, a return, an open jaw
BSB → LIS / OPO → BSB and the three-leg example above on future dates.
Compare results manually at the same time with identical market, passenger,
fare and bag settings. Check total versus per-passenger amounts, next-leg
tokens, time zones, codeshares, seller identity, missing fares and expiry.
Count all requests. Keep sanitized fixtures only where permitted.

**Exit condition** — a complete multi-city result, with known permission and
cost for each enabled source. If only
Google is available, release a clearly identified single-source pilot.
Keep independent TAP as an outstanding requirement.

### 2. Introduce the flight domain and storage

- Add pure contracts in `shared/flight.ts` and `backend/src/flight/` with
  domain, application, providers, persistence and ports. Give each provider
  a capability declaration and a cancellable search operation. Keep the
  property provider's HTML parsing and listing verification separate.
- Add forward-only migrations in `backend/supabase/migrations/` and regenerate
  `shared/database.types.ts` from local Supabase. Keep property tables untouched.

| Proposed table | Responsibility |
| --- | --- |
| `flight_searches`, `flight_search_legs` | Enabled state, revision, sources, trip type, market, currency, cabin, passenger mix and ordered airport/date pairs with optional flight pins. Save edits atomically and start a new revision on criteria changes. |
| `flight_source_runs` | Job, search revision, provider, scope, leg position, request counts, coverage, timestamps and sanitized outcome. Keep separate because `crawl_source_runs` constrains sources and references property searches. |
| `flight_itineraries`, `flight_segments` | Stable journey identity with leg and segment order. Preserve the observed schedule with each sample. |
| `flight_price_observations` | Job, search revision, provider, itinerary, optional leg, scope, fare identity, total minor units, currency, observed time and expiry if known. |

Use one lease-checked transactional save per source result. Validate membership
in the claimed snapshot. Uniqueness covers job, revision, provider, itinerary,
scope, leg and fare variant, including whole-ticket rows with a null leg.
Index series keys by descending observation time. Keep no-result, partial,
rate-limited and failed outcomes in source runs. Preserve the last good sample
with its age. Enforce the provider's retention window.

Follow the current authenticated shared-search model for the personal app.
Travel dates and snapshots will be visible to all authenticated accounts.
If private trips are needed, scope searches, observations, source runs and job
snapshots together before launch. Deny anonymous reads and restrict quote writes
and scheduling RPCs to the worker. Avoid passenger names, raw responses and tokens.

### 3. Extend the worker and schedule

Reuse the [existing scheduler](../backend/src/runtime/poll-worker.ts) and
[Postgres queue](../backend/supabase/migrations/20261120101344_listings_model.sql).
The worker sleeps 30 seconds after each cycle. Correct the hourly description
in the README and operations guide during implementation.

| Work | Local hours | Mechanism |
| --- | --- | --- |
| Property collection | 06:00, 14:00, 22:00 | Existing Brasília database slots |
| Property validation | 00:00, 08:00, 16:00 | Existing [systemd timer](../backend/scripts/house-validator.timer), host local time with up to five minutes of jitter. Verify host time zone |
| Flights | **10:00, 20:00** | New Brasília database slots |

1. Add `flight_collect` to the job kind constraint. Give flights their own
   latest-due-slot function and worker-only enqueue RPC. Use the existing
   advisory lock, single active job index and lease. Key scheduled uniqueness
   by kind and slot and update both replay queries. No additional OS cron.
2. Try house scheduling first, then flights, isolating failures so manual work
   still runs. Skip disabled or expired profiles using the first origin's local
   date. On busy, retry next poll. After downtime consider only the latest due
   slot per kind. Record actual observation time. Never backfill old fares.
   A busy or offline host may delay or miss a sample.
3. Generalize the claim, lease, cancellation and finish logic in
   [execute-run.ts](../backend/src/runtime/execute-run.ts) and
   [the worker store](../backend/src/runtime/supabase-worker-store.ts).
   Branch in `claim_crawl_job` before snapshotting and decoding. Today every
   claim seeds and maps property searches. Use typed job variants, preserve
   the 30-second renewal and 120-second expiry, and prevent property email
   or validation paths from receiving flights.
4. Add flight-specific manual enqueue with replay protection and cooldown.
   Honor the master schedule switch and the flight schedule switch. When a
   provider key is configured, enable flight collection and scheduling by default.
   Gate live calls per provider. Deploy a worker that understands the new
   kind before enabling enqueue. Drain flight jobs before rolling back.

### 4. Connect providers and UI

Implement the approved adapters independently. Support vendor-specific
authentication, JSON or XML bodies, response validation, cancellation and
bounded timeouts. The current [HTTP helper](../backend/src/platform/http-client.ts)
issues GETs and retries automatically. Add explicit retry policy for billable
requests. Honor rate limits, avoid retrying ambiguous charged requests and
log only source, scope, request counts, latency and sanitized errors. Keep API
keys in the backend environment. One provider failure yields a partial run
when another succeeds.

Add `frontend/src/features/flights/` and a **Voos** route in the existing
Portuguese UI. Allow adding, removing and reordering dated legs, including
different arrival and next departure airports. Validate distinct airport
codes, chronological local dates and provider limits. Show projected requests
before enabling a search. Show the itinerary price history, observed minimum,
latest quote, change, timestamp, freshness, gaps and source labels.
Integrate flight status into **Execuções** and filter the property dashboard's
latest-job query so it still reports house work.

### 5. Verify and roll out

- Unit fixtures cover time zones, overnight connections, open jaws, malformed
  responses, duplicate options, token chains, BRL rounding and incomplete fares.
- Local Supabase tests cover boundary times, midnight, concurrent polls, busy
  jobs, restart, stale tokens, search edits, RLS, duplicate writes, unchanged
  samples and a missing leg. Re-run all existing property scheduling tests.
- Playwright covers saved searches, two providers, a pinned flight disappearing,
  partial failures, chart labels, mobile layout and keyboard controls. Run after
  backend integration tests because they share the same disposable database.
- Pilot one search for seven days. Expect 14 scheduled slots, inspect gaps and
  charges, compare matched fares manually and verify house and validation runs
  remain intact. Enable additional searches only within budget. Keep hotels
  for a future domain sharing the runtime and scheduling infrastructure.
