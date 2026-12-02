# Web product engineering and launch checklist

## Before changing code

- Identify the framework, runtime, package manager, lockfile, routes, rendering mode, build/test commands and deployment target.
- Inspect existing design tokens, components, analytics, auth, payments, CMS, API contracts, environment variables and deployment workflows.
- Record baseline behavior and build/test status. Preserve working routes, content, SEO metadata, URLs and conversion flows.
- Choose the smallest architecture that fits the product; do not migrate frameworks or add major services without a clear reason.

## Product behavior

- Define a complete critical user journey from landing page to the user's first valuable action.
- Implement loading, empty, error, retry, offline and permission states where relevant.
- Ensure forms validate, recover from errors, and clearly communicate what happens to submitted data.
- Support keyboard navigation, focus visibility, semantic structure, screen readers, zoom, contrast, mobile and reduced motion.
- Verify all primary routes at narrow and wide viewport sizes.
- Use secure authentication, session handling, authorization and server-side validation for protected operations.
- Never expose API keys, service-role credentials or private secrets in browser bundles.

## Technical SEO and indexing

- Check HTTP status, redirects, canonical URL, robots meta/header, robots.txt, sitemap and indexable route coverage.
- Use unique, accurate title and description metadata for every important indexable page.
- Keep one meaningful H1, ordered headings, descriptive link text, and original page content.
- Add Open Graph and social preview metadata for pages intended to be shared.
- Use JSON-LD/structured data only when the actual page content meets the relevant official schema and search-engine rules.
- Handle locale routing, canonical URLs and hreflang as one consistent system; avoid duplicate indexable variants.
- Test generated HTML and crawl behavior; do not rely only on a client-side app screenshot.

## Performance and reliability

- Measure Core Web Vitals and real loading behavior; distinguish lab scores from field data.
- Optimize image dimensions/formats, font loading, code splitting, critical CSS and cache policy without reducing accessibility.
- Check browser console errors, failed network requests, hydration errors and server logs.
- Test slow network, small screen, keyboard-only usage and current supported browsers.
- Add monitoring only with a documented privacy/data purpose and a clear retention plan.

## Security, privacy and payments

- Inventory collected data, third-party SDKs, cookies, local storage, server logs and analytics events.
- Use HTTPS, secure cookies, CSRF protection where applicable, CSP and safe output handling.
- Validate and authorize on the server; never trust client-side role or price values.
- Prefer hosted checkout or official provider components; never store raw payment-card details.
- Use webhook signature validation, idempotency and reliable payment-state reconciliation.
- Provide accurate privacy, cookie and account-deletion flows where required.
- Review legal, tax, consumer and privacy requirements for the actual target markets; mark items for legal review rather than inventing answers.

## Launch and growth

- Verify the production build and deployment preview using exact commands and observed output.
- Prepare rollback, monitoring, support and incident ownership before production.
- Verify domain, DNS, TLS, redirects and environment configuration; production changes require user approval.
- Confirm analytics events and conversion definitions before driving traffic.
- Prepare launch messaging, landing assets, SEO/ASO where applicable and a measurable first experiment.
- Do not call a site launched until the live URL is tested and the user has approved deployment.
