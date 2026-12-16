# Decision Helper

A static web app for making decisions with decision trees. Each model is a YAML file with costs (or values), chances and formulas. People set their own numbers and see:

- the recommended option and how far ahead it is of the next best one,
- **what could change the decision**: the smallest single change that would make another option win,
- **how the values roll up**: every node with its chance, value and the math behind it.

It runs entirely in the browser. There is no server code, no build step and no runtime dependency to update.

## Run it locally

```sh
node scripts/serve.mjs        # then open http://localhost:8080/
```

Any static file server works too; open `public/index.html` through it (browsers block ES modules from `file://`).

## Test

```sh
node --test tests/*.test.mjs
```

The tests check the built-in models against hand calculations (car repair: diagnostic 17,838.50, 1,311.50 below buying a new car; COVID vaccination: vaccinate ahead by 918.23), the "what could change the decision" results, validation messages, the AI prompt's example and share links.

## Deploy to Cloudflare

```sh
sh scripts/deploy-cloudflare.sh
```

This runs the tests, then `npx wrangler@4 deploy`, which uploads `public/` as a Cloudflare Worker with static assets (configured in `wrangler.jsonc`). Before the first deploy, either run `npx wrangler@4 login`, or set `CLOUDFLARE_API_TOKEN` (permission: Workers Scripts: Edit) and, if needed, `CLOUDFLARE_ACCOUNT_ID`. Security headers are in `public/_headers`.

## Deploy to GitHub Pages

`.github/workflows/pages.yml` runs the tests and publishes `public/` on every push to `main` (or by hand from the Actions tab). Once, in the repository's Settings → Pages, set Source to "GitHub Actions". The site is then at `https://<user>.github.io/decision-helper/`.

GitHub Pages ignores `public/_headers`. The content security policy and referrer policy are also set with `<meta>` tags in `index.html`; `frame-ancestors`, `nosniff`, `Permissions-Policy` and the long font cache apply only on Cloudflare.

## Models

Built-in models live in `public/models/` and are listed in `public/models/index.json`. People can also open a model from a URL, paste or upload YAML, or edit any model in the app.

The format is documented in [docs/schema.md](docs/schema.md). In short:

```yaml
tree: car_repair
title: Repair the car or replace it?
objective: min                # min: lowest cost wins; max: highest value wins
unit: USD
inputs:                       # shared values people can change
  - { var: incoming_repairs, label: Incoming repair costs, default: 12250, group: Proceed with diagnostic, level: key }
root:
  label: What should I do with the car?
  type: decision              # picks the best child
  children:
    - label: Proceed with diagnostic
      type: chance            # sum of chance × child value
      value: expected + incoming_repairs
      children:
        - { label: Simple fix, prob: 0.3, value: 1700 }
        - { label: Harder fix, prob: remainder, value: 7255 }
    - { label: Buy new car, value: 19150 }
```

`public/ai-prompt.txt` is a prompt visitors can give their own AI assistant to build a model (the "Copy AI prompt" button in the app).

## Share links

| Model | Link |
|---|---|
| Built-in | `?tree=car_repair` |
| At a URL | `?url=https://…/model.yaml` |
| Anything else | `#m=<YAML compressed with deflate, base64url>` |

People's own values are added after `#` as `input=value` pairs, for example `#replacement_car=23000&harder_fix.prob=0.8`, so a link can open with the defaults or with someone's numbers (useful for bookmarks). Everything after `#` stays in the browser.

## Project layout

```
public/                 everything that is deployed
  index.html, app.css, app.js
  engine/expr.js        formula parser and interpreter (no eval)
  engine/model.js       reads and checks YAML models
  engine/evaluate.js    calculates the tree; finds what could change the decision
  engine/share.js       share links and compression
  ui/format.js          number formatting
  models/               built-in models
  vendor/js-yaml.mjs    js-yaml 4.1.0 (MIT), vendored as one file
  fonts/                Atkinson Hyperlegible Next and Mono (SIL OFL), self-hosted
  ai-prompt.txt         prompt for building models with an AI assistant
scripts/serve.mjs       local server, no dependencies
scripts/deploy-cloudflare.sh
tests/                  node:test tests, no dependencies
```

## Built to last

- Plain HTML, CSS and JavaScript modules that browsers run directly; nothing to compile.
- The only third-party code is js-yaml 4.1.0, copied into `public/vendor/`, and the two fonts in `public/fonts/`. Nothing is fetched from other sites at runtime.
- Compression uses the browser's built-in `CompressionStream`.
- Node.js is needed only to run the tests, the local server and the deploy script.
