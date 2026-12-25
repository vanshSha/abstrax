import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { parseEnv } from 'node:util';

const localEnv = existsSync('.env.local') ? parseEnv(readFileSync('.env.local', 'utf8')) : {};
const url = (process.env.SUPABASE_URL ?? localEnv.SUPABASE_URL ?? '').trim();
const publishableKey = (process.env.SUPABASE_PUBLISHABLE_KEY ?? localEnv.SUPABASE_PUBLISHABLE_KEY ?? '').trim();
const configPath = 'dist/supabase-config.json';
rmSync(configPath, { force: true });

if (url || publishableKey) {
  const projectUrl = URL.canParse(url) ? new URL(url) : null;
  if (!projectUrl || projectUrl.protocol !== 'https:' ||
      projectUrl.username || projectUrl.password || projectUrl.search ||
      projectUrl.hash || projectUrl.pathname !== '/' ||
      !/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey)) {
    throw new Error('Set SUPABASE_URL to your HTTPS project origin and SUPABASE_PUBLISHABLE_KEY to your sb_publishable_ key.');
  }
  writeFileSync(configPath, JSON.stringify({ url: projectUrl.origin, publishableKey }));
}

execFileSync('node', ['build-monaco.mjs'], {stdio:'inherit'});
execFileSync('node', ['node_modules/typescript/bin/tsc'], {stdio:'inherit'});
writeFileSync('dist/visualizer.js', readFileSync('dist/trace-contract.js', 'utf8') + '\n' + readFileSync('dist/visualizer.js', 'utf8'));
for (const [name,ext] of [['app','js'],['style','css'],['visualizer','js'],['java-trace','js']]) {
  const bytes = readFileSync('dist/' + name + '.' + ext);
  const digest = createHash('sha256').update(bytes).digest('hex').slice(0,12);
  const filename = name + '-' + digest + '.' + ext;
  writeFileSync('dist/' + filename,bytes);
  const reference = new RegExp('"' + name + '(?:-[a-f0-9]{12})?\\.' + ext + '"','g');
  for (const page of readdirSync('dist').filter(file => file.endsWith('.html'))) {
    const path = 'dist/' + page;
    writeFileSync(path,readFileSync(path,'utf8').replace(reference,'"'+filename+'"'));
  }
}

// Remove older versioned files after all HTML references have been updated.
const referencedAssets = new Set(
  readdirSync('dist').filter(file => file.endsWith('.html'))
    .flatMap(file => Array.from(readFileSync('dist/' + file, 'utf8')
      .matchAll(/(?:app|style|visualizer|java-trace)-[a-f0-9]{12}\.(?:js|css)/g), match => match[0]))
);
for (const file of readdirSync('dist')) {
  if (/^(?:app|style|visualizer|java-trace)-[a-f0-9]{12}\.(?:js|css)$/.test(file) &&
      !referencedAssets.has(file)) rmSync('dist/' + file);
}

// Keep the CSP hash in sync with the small inline theme script in the HTML pages.
if (existsSync('vercel.json')) {
  const config = JSON.parse(readFileSync('vercel.json', 'utf8'));
  const scripts = new Set(readdirSync('dist').filter(file => file.endsWith('.html'))
    .flatMap(file => Array.from(readFileSync('dist/' + file, 'utf8')
      .matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g), match => match[1]).filter(Boolean)));
  if (scripts.size !== 1) throw new Error('Expected the same inline theme script on every HTML page. Review the CSP before deploying.');
  const scriptHash = createHash('sha256').update([...scripts][0]).digest('base64');
  const header = config.headers?.flatMap(rule => rule.headers ?? [])
    .find(entry => entry.key.toLowerCase() === 'content-security-policy');
  if (!header || !/'sha256-[^']+'/.test(header.value)) throw new Error('Missing Content Security Policy script hash.');
  header.value = header.value.replace(/'sha256-[^']+'/, "'sha256-" + scriptHash + "'");
  writeFileSync('vercel.json', JSON.stringify(config, null, 2) + '\n');
}
