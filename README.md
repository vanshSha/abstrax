# Abstrax

Abstrax is a static learning website for software engineers. The current learning track is System Design, with a Low-Level Design roadmap and a High-Level Design landing page.

## Project structure

```text
abstrax/
├── README.md
├── .env.example             # Optional Supabase configuration template
├── app.ts                   # Site navigation, search, themes and modules
├── java-trace.ts            # Java parser, validator and interpreter worker
├── visualizer.ts            # Visualize Code editor, controls and panels
├── trace-contract.ts       # Development trace codec
├── monaco-entry.mjs         # Editor integration
├── monaco-worker.mjs        # Editor worker entry
├── build-monaco.mjs         # Builds the editor assets
├── build.mjs                # Compiles code and versions assets
├── package.json
├── package-lock.json
├── tsconfig.json
├── docs/trace-contract.md
├── tests/                   # Interpreter and trace regression tests
└── dist/                    # Website served by a static server
    ├── index.html
    ├── system-design.html
    ├── lld.html
    ├── hld.html
    ├── visualize-code.html
    ├── style.css
    ├── monaco-workspace.css
    ├── monaco-workspace.js
    ├── app.js
    ├── visualizer.js
    ├── java-trace.js
    ├── trace-contract.js
    └── versioned CSS and JavaScript assets
```

## Where to make changes

| Change | Edit |
| --- | --- |
| Homepage text and layout | `dist/index.html` |
| Module titles, descriptions, status, links, and illustrations | `app.ts` |
| LLD topics, descriptions, and tab labels | `dist/lld.html` |
| Search suggestions, keyboard controls, navigation, or theme behavior | `app.ts` |
| Colors, spacing, typography, or responsive styles | `dist/style.css` |
| Footer labels, social links, or email | Footer markup in the five HTML pages |
| Java syntax, validation, limits or execution | `java-trace.ts` |
| Visualize Code controls and panels | `visualizer.ts` |
| Visualize Code page structure | `dist/visualize-code.html` |

The HTML pages and `dist/style.css` are editable source files, even though they live in `dist/`. Keep them when rebuilding. Run `npm run build` after edits. The build compiles the TypeScript files, builds the editor assets, versions CSS and JavaScript, and updates HTML references.

## Supabase configuration

Supabase configuration is optional. This Downloads copy has blank values in `.env.example`. To create a browser-safe `dist/supabase-config.json`, supply your project values before building.

1. Copy `.env.example` to `.env.local` and fill in your project URL and publishable key.
2. Review `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in `.env.local`. You can also set these as shell environment variables, which take precedence over the file.
3. Run `npm run build`. The build creates `dist/supabase-config.json` with the browser-safe configuration. With both values unset, the site builds in static mode.

The site currently serves the configuration for future integration. Its pages and module data do not query Supabase, and there are no sign-in or progress features. Use only the publishable key here. Keep database passwords, secret keys, and service-role keys out of the frontend.

## Deployment

Serve `dist/` with a static host. The `.openai` folder is optional for local development and other static hosts. Its hosting manifest points to the existing Abstrax site, so use a separate project ID if you want to deploy an independent Sites copy.

## Vercel security

The root `vercel.json` adds a Content Security Policy, blocks framing and MIME sniffing, limits browser permissions, and restricts referrer information. `npm run build` updates the policy's inline-script hash when the theme bootstrap script changes. These headers take effect after the Vercel deployment includes `vercel.json`.

Vercel's platform firewall provides automatic DDoS mitigation. In the Vercel project dashboard, open **Firewall → Traffic** to review unusual request spikes. For suspected automated traffic, start **Bot Protection** in **Log** mode, check for legitimate clients, then use **Challenge** if the matches are abusive. During an active targeted attack, enable **Attack Mode** from the Firewall overview for a limited period. These are hosting controls and cannot be enabled by JavaScript running in the visitor's browser.

The code editor runs the supported Java subset in a browser worker with execution limits. The site currently has no public server endpoint for executing user code. Keep private Supabase keys out of `dist/` and the repository. The publishable key can be exposed to browsers, so protect any future Supabase tables with appropriate Row Level Security policies.

## Visualize Code

Open **Visualize Code** from the navigation. Paste a Java example, run it, and use the playback controls to inspect the recorded steps. `visualizer.ts` controls playback and renders the panels. `java-trace.ts` parses and interprets the supported Java subset in a browser worker. The worker has execution limits and does not load libraries or run code through a JVM. The editor lists the supported features.

### Using the workspace

1. Open `visualize-code.html` and enter Java code with a `main` method.
2. Click **Visualize Code** to validate and run it.
3. Use Previous, Next, Play/Pause, Reset or the timeline to inspect steps. Click a line number to set a breakpoint.
4. Switch between Beginner, Developer and DSA modes. DSA mode includes a complexity estimate after a successful run.
5. Inspect the stack, heap, variables, console, condition evaluation and loop tables. Errors show a category and a source location where available.

The editor and worker use the same source text. Changing code requires another run. The memory model is conceptual and does not represent a real JVM heap.

### Supported operations and limits

- `String.length()`, `charAt(int)`, `substring(int, int)`, `indexOf(String)`, `equals(String)`, and concatenation.
- `Integer.MAX_VALUE` (2147483647) and `Integer.MIN_VALUE` (-2147483648).
- Java characters can be used as array indexes, such as `counts[text.charAt(i)]++`, when the index fits the array.
- Arrays support up to **1,000 elements** each. Larger requests produce an Array Limit Error. Indexes must be within the allocated array.
- The interpreter retains its 100,000-step trace limit, 5-second worker timeout, 12,000-character source limit, 30 active frames, 60 heap entries, 4,000-character String limit and 8,000-character console limit.

String operations include inputs, results, source positions and explanations in the trace. This is an educational Java subset. Unsupported methods and library features produce diagnostics.

### Code and tests

| File | Purpose |
| --- | --- |
| `java-trace.ts` | Parser, validation, interpreter, limits and trace generation |
| `visualizer.ts` | Playback controls, editor and trace panels |
| `trace-contract.ts` | Development trace codec and parity checks |
| `docs/trace-contract.md` | Trace format design |
| `tests/` | Interpreter and trace regression tests |

After changing TypeScript, run `npm run build`. To run the current regression tests, use

```sh
node --test tests/*.test.mjs
```

The trace contract is opt-in on localhost using `visualize-code.html?traceContract=1`. Full snapshots remain available as the reference and fallback.

### Example to try

```java
public class Main {
    public static void main(String[] args) {
        String text = "ABA";
        int[] counts = new int[1000];
        for (int i = 0; i < text.length(); i++) {
            counts[text.charAt(i)]++;
        }
        System.out.println(counts[65]);
    }
}
```

The console prints `2`. Step through the loop to see the current index, the character access and the updated array cell. Java promotes a `char` to its UTF-16 numeric value when used as an array index. The index must fit the array.

### Debugger controls

| Control | What it does |
| --- | --- |
| Previous / Next | Move one recorded step backward or forward. |
| Play / Pause | Start or stop automatic playback. |
| Reset | Return to the beginning of the recorded trace. |
| Step Into | Advance into a called method. |
| Step Over | Advance past a method call. |
| Step Out | Move to the caller after the current method finishes. |
| Run to Cursor | Continue to the selected source line when it is reached. |
| Speed | Change playback speed. |
| Timeline | Jump to a recorded state. |

Click a line number to toggle a breakpoint. Playback pauses before the next execution of that line. The source markers distinguish the last executed line from the next line to execute.

### Learning modes

- **Beginner** emphasizes plain-language explanations and changes in values.
- **Developer** exposes stack frames, object references and runtime state.
- **DSA** emphasizes array operations, loop behavior and estimated time and space complexity.

Complexity is inferred from the source structure. The execution summary describes the observed run. An estimate may be incomplete for code outside the supported subset.

### Errors and limits

The editor reports specific diagnostics where possible. An invalid `charAt` or `substring` index produces a Runtime Error. An unsupported String method produces an Unsupported Feature diagnostic. An array longer than 1,000 elements produces an Array Limit Error. Use **Jump to line** to locate the problem, edit the source and run again.

The interpreter runs in a browser worker. Long or resource intensive programs can stop at a limit. The final recorded state is available when the trace step limit is reached. Large arrays and long traces can still use substantial browser memory.

### Local development

From the project folder, run `npm ci`, then `npm run build`. Start a local server with `python3 -m http.server 8000 --directory dist` and open [Visualize Code](http://localhost:8000/visualize-code.html).

Run `npm run test:trace-contract` for the trace parity suite. After building, `node --test tests/*.test.mjs` also runs the String, integer constant and array limit tests. The development trace flag can be enabled at [the local test page](http://localhost:8000/visualize-code.html?traceContract=1).
