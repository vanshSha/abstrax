# Abstrax

Abstrax is a static learning website for software engineers. The current learning track is System Design, with a Low-Level Design roadmap and a High-Level Design landing page.

## Run locally

Install Node.js 22 or newer and Python 3. From the project folder, run:

```sh
npm ci
npm run build
python3 -m http.server 8000 --directory dist
```

Open [Abstrax locally](http://localhost:8000/).

## Project structure

```text
abstrax/
├── README.md
├── .env.example             # Supabase configuration template
├── .gitignore
├── .openai/hosting.json     # Existing OpenAI Sites deployment configuration
├── app.ts                   # Browser behavior and module data
├── build.mjs                # TypeScript compilation and asset versioning
├── package.json
├── package-lock.json
├── tsconfig.json
└── dist/
    ├── index.html           # Homepage and learning module cards
    ├── system-design.html   # Links to LLD and HLD
    ├── lld.html             # LLD roadmap, topic tabs, and design patterns
    ├── hld.html             # HLD landing page
    ├── style.css            # Editable styling for all pages
    ├── app.js               # Compiled JavaScript
    ├── app-*.js             # Versioned scripts used by the pages
    ├── style-*.css          # Versioned stylesheets used by the pages
    ├── geist.woff2          # Local Geist font
    └── font-license.txt
```

## Where to make changes

| Change | Edit |
| --- | --- |
| Homepage text and layout | `dist/index.html` |
| Module titles, descriptions, status, links, and illustrations | `app.ts` |
| LLD topics, descriptions, and tab labels | `dist/lld.html` |
| Search suggestions, keyboard controls, navigation, or theme behavior | `app.ts` |
| Colors, spacing, typography, or responsive styles | `dist/style.css` |
| Footer labels, social links, or email | Footer markup in the four HTML pages |

The HTML pages and `dist/style.css` are editable source files, even though they live in `dist/`. Keep them when rebuilding. Run `npm run build` after edits. The build compiles `app.ts`, creates content-hashed copies of the script and stylesheet, and updates the HTML references.

## Supabase configuration

1. Copy `.env.example` to `.env.local`.
2. Set `SUPABASE_URL` to the project's HTTPS URL and `SUPABASE_PUBLISHABLE_KEY` to its `sb_publishable_` key. You can also set these as shell environment variables, which take precedence over the file.
3. Run `npm run build`. The build creates `dist/supabase-config.json` with the browser-safe configuration. With both values unset, the site builds in static mode.

The site currently serves the configuration for future integration. Its pages and module data do not query Supabase, and there are no sign-in or progress features. Use only the publishable key here. Keep database passwords, secret keys, and service-role keys out of the frontend.

## Deployment

Serve `dist/` with a static host. The OpenAI Sites manifest points to the existing Abstrax site, so use a separate project ID if you want to deploy an independent Sites copy.
