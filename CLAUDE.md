# Working on Decision Helper

Read [docs/development.md](docs/development.md) for layout, tests and deploys, and [docs/schema.md](docs/schema.md) for the model format. `README.md` is for end users; keep developer detail out of it.

Rules:

- No build step, no npm dependencies, no CDN or other runtime fetches from third-party sites. Plain ES modules in `public/` that browsers run as they are.
- Keep every asset and fetch path relative: the public site is served under `/decision-helper/` on GitHub Pages.
- Formulas are parsed by `public/engine/expr.js`; never use `eval` or `new Function` (the CSP blocks them anyway).
- Run `npm test` after any change. Pushing to `main` deploys the site, so don't push failing tests.
- Changing `public/ai-prompt.txt`: copy the new text into the prompt block in `README.md` (a test compares them), and keep its example valid with the results stated after it.
- Adding a built-in model: put the YAML in `public/models/`, list it in `public/models/index.json`, add a test that checks its result against a hand calculation, and add a link to it in the README's "Try a built-in model" list.
- Changing security headers: update both `public/_headers` and the `<meta>` tags in `public/index.html`.
