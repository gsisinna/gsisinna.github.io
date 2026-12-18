# gsisinna.github.io

Personal site and blog of Gabriele Sisinna, built with [Astro](https://astro.build) and deployed to
GitHub Pages.

## Quick start

```bash
npm install
npm run dev      # http://localhost:4321, drafts included
npm run build    # production build in dist/, drafts excluded
npm run preview  # serve the production build (strict CSP) locally
npm run assets   # regenerate the social preview image and icons
npm test         # robot kinematics and work-cell tests (tsx + node:test)
```

Pushing to `main` deploys automatically (`.github/workflows/deploy.yml`).

## Writing a post

### 1. Create it from a template

```bash
npm run new -- "My post title"
npm run new -- "Fixing colcon caching" --template note --tags "ros 2, tooling"
```

This creates `src/content/journal/<slug>.md` with today's date and `draft: true`.

| Template | Use it for |
| --- | --- |
| `templates/article.md` | Long-form posts. Contains an example of every building block (callouts, code, images, tables). |
| `templates/note.md` | Short notes: one problem, one fix. |

The [Front Matter](https://frontmatter.codes) VS Code extension also picks these templates up
(`frontmatter.json`).

### 2. Preview while you write

Run `npm run dev` and open `http://localhost:4321/journal/<slug>/`. Drafts show a yellow
"Draft" label and never appear in the production build, RSS, sitemap, or search.

### 3. Publish

Set `draft: false`, commit, and push.

### Front matter

| Field | Required | Notes |
| --- | --- | --- |
| `title` | yes | |
| `excerpt` | yes | 1–2 sentences. Used in lists, search, RSS, and link previews. |
| `date` | yes | `YYYY-MM-DD` publish date. |
| `updated` | no | Set when you meaningfully revise a post. Shown as "Updated …". |
| `tags` | no | Lowercase, e.g. `["ros 2", "cpp"]`. Each tag gets its own page. |
| `image` | no | Cover image URL or `/images/name.jpg` (files go in `public/images/`). 16:9 works best. |
| `imageAlt` | no | Describes the cover for screen readers. Defaults to the title. |
| `imageFit` | no | `cover` (default) crops to fill, for photos. `contain` shows the whole image on a light card, for diagrams, screenshots, logos, and transparent PNGs. `art` shows generated cover art whole on a dark background. |
| `imagePosition` | no | Focal point when cropping, e.g. `left`, `30% center`. |
| `readingTime` | no | Computed automatically; set only to override. |
| `draft` | no | `true` hides the post outside `npm run dev`. |

### Building blocks

Code blocks are highlighted by language ([Shiki](https://shiki.style), `vitesse-dark` theme) and
get a header with the language and a copy button.

````md
```cpp title="node.cpp" showLineNumbers {3}
// title → file label, showLineNumbers → line numbers, {3} → highlight line 3
```

```ts
const a = 1; // [!code --]
const a = 2; // [!code ++]
const b = 3; // [!code highlight]
```
````

Callouts (`callout-note`, `callout-tip`, `callout-warn`), figures, and collapsible sections use
small HTML blocks; copy them from `templates/article.md` or use the VS Code snippets in
`.vscode/blog.code-snippets` (`callout`, `figure`, `code`, `details`).

Posts with three or more `##` headings get an automatic table of contents. Article images
can be clicked to open full size; give each one a meaningful `alt` text and, when useful, a
`<figcaption>`.

Inline HTML is sanitized: scripts, event handlers, and `style` attributes are removed.

## Adding a project

```bash
npm run new -- "My robot driver" --template project --tags "C++, ROS 2"
```

This creates `src/content/projects/<slug>.md` (a draft) from `templates/project.md`. Fill in the
summary, highlights, stack, and links, then set `draft: false`. Projects with `featured: true`
appear on the home page (the first two by `order`); all projects are listed on `/projects/`.

## Share images

Every post gets its own 1200×630 preview image at `/og/<slug>.png`, generated at build time by
`src/pages/og/[slug].png.ts` from the title, tags, date, and reading time (layout in
`src/lib/og.ts`). Nothing to do when you write a post. The home page uses
`public/og-default.png` (`npm run assets`).

## Editing the site

| What | Where |
| --- | --- |
| Bio, headline, experience, skills, links | `src/data/profile.ts` |
| Profile photo (optimized automatically; use a square 800px+ image) | `src/assets/avatar.jpg` |
| Icons | `src/components/Icon.astro` |
| Global styles, light/dark theme tokens, animations | `src/styles/base.css` |
| Theme toggle, scroll reveal (`data-reveal`), reading progress | `src/scripts/site.ts` |
| Header, footer, SEO metadata | `src/layouts/BaseLayout.astro` |
| Home page | `src/pages/index.astro` |
| Projects | `src/content/projects/`, `src/pages/projects.astro` |
| Notes archive / post page | `src/pages/journal/` |
| Topics | `src/pages/tags/` |
| Markdown pipeline (sanitizer, syntax highlighting) | `astro.config.mjs` |
| Social preview image and icons (`npm run assets`) | `scripts/generate-assets.mjs` |
| Post cover art and in-post diagrams/charts (`npm run covers`) | `scripts/covers.mjs` |
| CAGED post diagrams, tabs and tables (`npm run caged`, verified before writing) | `scripts/caged.mjs` |
| Home robot, 3D: UR5e kinematics, work cell, three.js scene | `src/scripts/robot/`, `tests/` |
| Home robot, 2D fallback and the demos in its post | `src/scripts/robot-arm.ts`, `src/scripts/robot-demos.ts` |
| Home robot model (`npm run robot-model`: UR5e + Robotiq 2F-85 from MuJoCo Menagerie, BSD) | `scripts/robot-model.mjs` → `public/models/` |

## Security notes

- Production pages ship a Content Security Policy that allows only bundled scripts plus one
  hashed inline script (theme + frame-busting) in `BaseLayout.astro`. Do not add inline
  `<script>` tags or `on*=` attributes; put code in `src/scripts/` instead.
- `script-src` also has `'wasm-unsafe-eval'`, which lets the home robot's mesh decoder compile
  WebAssembly. It does not allow `eval()`.
- Markdown HTML is sanitized (no scripts, event handlers, or `style` attributes).
- GitHub Pages cannot set HTTP headers, so `frame-ancestors` is emulated with a frame-busting check.
