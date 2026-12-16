# Developing Decision Helper

A static web app: plain HTML, CSS and JavaScript modules that browsers run directly. There is no server code, no build step and no runtime dependency to update. Node.js is needed only for the tests, the local server and the Cloudflare deploy script.

## Run it locally

```sh
npm start                     # node scripts/serve.mjs, then open http://localhost:8080/
```

Any static file server works too; serve `public/` (browsers block ES modules from `file://`).

## Test

```sh
npm test                      # node --test tests/*.test.mjs
```

The tests check the built-in models against hand calculations (car repair: diagnostic 17,838.50, 1,311.50 below buying a new car; COVID vaccination: vaccinate ahead by 918.23), the "what could change the decision" results, validation messages, the AI prompt's example, that the README carries the current AI prompt, and share links.

## Project layout

```
public/                 everything that is deployed
  index.html, app.css, app.js
  engine/expr.js        formula parser and interpreter (no eval)
  engine/model.js       reads and checks YAML models
  engine/evaluate.js    calculates the tree; finds what could change the decision
  engine/share.js       share links and compression
  ui/format.js          number formatting
  models/               built-in models, listed in models/index.json
  vendor/js-yaml.mjs    js-yaml 4.1.0 (MIT), vendored as one file
  fonts/                Atkinson Hyperlegible Next and Mono (SIL OFL), self-hosted
  ai-prompt.txt         prompt for building models with an AI assistant
  _headers              security headers (Cloudflare only)
docs/schema.md          the model format
scripts/serve.mjs       local server, no dependencies
scripts/deploy-cloudflare.sh
tests/                  node:test tests, no dependencies
.github/workflows/pages.yml   GitHub Pages deploy
```

## Models

Built-in models live in `public/models/` and are listed in `public/models/index.json` (`id`, `file`, `title`, `summary`). People can also open a model from a URL, paste or upload YAML, or edit any model in the app. The format is documented in [schema.md](schema.md). In short:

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

## The AI prompt

`public/ai-prompt.txt` is the prompt visitors give their own AI assistant to build a model (the "Copy AI prompt" button). The README shows the same text so people can copy it from GitHub. When you change the prompt, paste the new text into the README's prompt block too; a test fails if they differ. Its example must stay a valid model whose results match the line after it (also tested).

## Share links

| Model | Link |
|---|---|
| Built-in | `?tree=car_repair` |
| At a URL | `?url=https://…/model.yaml` |
| Anything else | `#m=<YAML compressed with deflate, base64url>` |

People's own values are added after `#` as `input=value` pairs, for example `#replacement_car=23000&harder_fix.prob=0.8`, so a link can open with the defaults or with someone's numbers. Everything after `#` stays in the browser. Links are built from the page's own address, so the app works under any path (such as `/decision-helper/` on GitHub Pages). Keep every asset path relative.

## Deploy

### GitHub Pages (the public site)

`.github/workflows/pages.yml` runs the tests and publishes `public/` on every push to `main`, or by hand from the Actions tab. The repository's Settings → Pages → Source must be "GitHub Actions". The site is at <https://g2010a.github.io/decision-helper/>.

GitHub Pages ignores `public/_headers`. The content security policy and referrer policy are therefore also set with `<meta>` tags in `index.html`; keep them in step with `_headers`. `frame-ancestors`, `nosniff`, `Permissions-Policy` and the long font cache apply only on Cloudflare.

### Cloudflare

```sh
npm run deploy                # sh scripts/deploy-cloudflare.sh
```

This runs the tests, then `npx wrangler@4 deploy`, which uploads `public/` as a Cloudflare Worker with static assets (configured in `wrangler.jsonc`). Before the first deploy, either run `npx wrangler@4 login`, or set `CLOUDFLARE_API_TOKEN` (permission: Workers Scripts: Edit) and, if needed, `CLOUDFLARE_ACCOUNT_ID`.

## Built to last

- Nothing to compile; browsers run the files as they are.
- The only third-party code is js-yaml 4.1.0, copied into `public/vendor/`, and the two fonts in `public/fonts/`. Nothing is fetched from other sites at runtime.
- Compression uses the browser's built-in `CompressionStream`.
