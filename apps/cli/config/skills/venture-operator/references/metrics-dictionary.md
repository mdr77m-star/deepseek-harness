# Product and growth KPI dictionary

Use these definitions consistently. Record the data source, time window, cohort, country, platform, and exclusions beside every number.

| Stage | Metric | Definition | Common diagnostic |
|---|---|---|---|
| Reach | Store impressions / qualified visits | Exposure in the relevant channel | Is the target audience reachable? |
| Intent | Listing or landing-page conversion | Installs or signups divided by qualified listing/landing visitors | Does the promise match user intent? |
| Activation | Activation rate | New users completing the first meaningful value event divided by eligible new users | Is time-to-value too long? |
| Engagement | Core actions per active user | Count of meaningful product actions per active user and period | Is the product used repeatedly? |
| Retention | D1 / D7 / D30 cohort retention | Cohort members active on the defined day/window divided by the original eligible cohort | Does the product solve a recurring problem? |
| Advertising | Match rate | Matched ad requests divided by eligible ad requests | Is fill constrained by geography, consent, format, or demand? |
| Advertising | Show rate | Served impressions divided by matched requests | Are ads actually rendered without disrupting UX? |
| Advertising | Realized eCPM | Publisher-reported earnings per thousand impressions in a defined report window | Which country/format/date mix changed? |
| Advertising | ARPDAU | Revenue for the period divided by average DAU | Does monetization scale with retained users? |
| Acquisition | CAC | Attributable acquisition spend divided by acquired customers/users for the same cohort and window | Is the channel economically viable? |
| Revenue | LTV | Expected contribution over the measured customer lifetime | Is the retention estimate defensible? |
| Business | Contribution margin | Revenue less listed variable and operating costs, divided by revenue | Does growth improve or worsen economics? |
| Quality | Crash-free users / ANR rate | Platform-defined reliability for the same release cohort | Is quality blocking retention? |

## Ad revenue equation

ad revenue = DAU × sessions/user/day × ad requests/session × match rate × show rate × realized eCPM ÷ 1000 × days

Use actual publisher reports for eCPM, matched requests, impressions and finalized earnings. Use consistent denominators for one format and cohort: match rate is matched requests divided by eligible requests; show rate is served impressions divided by matched requests. If the source already reports served impressions, use that count directly rather than multiplying it by match and show rates again.

## Guardrails

- Do not use CTR as a target for accidental or encouraged clicks.
- Never incentivize ad clicks, manipulate traffic, hide close buttons, or misrepresent ads as app controls.
- Retention and core-task success matter more than raw session count.
- A model's output is not an analytics observation.
- Do not label revenue minus a subset of costs as accounting profit.
