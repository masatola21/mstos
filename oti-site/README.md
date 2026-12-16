# O.T.Iテクノ Cloudflare Pages

Build the Pages project from this directory (`oti-site`) in the parent repository. Set the build output directory to `public`; no build command is needed. Functions are in `functions/api/contact.js`.

## Turnstile

Create a production Turnstile widget for `oti.mstcorp.info`. Replace `TURNSTILE_SITE_KEY` in `index.html` with its public site key. Add the private key to the Cloudflare Pages production secrets as `TURNSTILE_SECRET_KEY`.

## Email

The contact endpoint sends inquiry notifications and an automatic acknowledgement through Resend. Add these production variables in Cloudflare Pages:

- `INBOX_EMAIL`: O.T.Iテクノ's Gmail destination (provided separately; do not commit it to this public repository)
- `FROM_EMAIL`: an address on a domain verified in Resend
- `RESEND_API_KEY`: Resend API key (secret)

## Custom domain

In the Pages project's Custom domains, add `oti.mstcorp.info`. Configure DNS after associating the hostname with the Pages project. For this repository, set the Pages project root directory to `oti-site` and output directory to `public`.
