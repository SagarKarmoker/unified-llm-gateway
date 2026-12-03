const PLACEHOLDER_KEY = 'sk_ullm_...';

/** The console knows the key prefix (never the secret), so snippets stay copy-paste shaped. */
export const bearer = (prefix?: string): string =>
  prefix ? `Bearer ${prefix}...` : `Bearer ${PLACEHOLDER_KEY}`;

export function chatSnippet(prefix?: string, model = 'MODEL_ALIAS'): string {
  return [
    `curl ${window.location.origin}/v1/chat/completions \\`,
    `  -H "Authorization: ${bearer(prefix)}" \\`,
    '  -H "content-type: application/json" \\',
    `  -d '{"model":"${model}","messages":[{"role":"user","content":"hello"}]}'`,
  ].join('\n');
}

export function modelsSnippet(prefix?: string): string {
  return [
    `curl ${window.location.origin}/v1/models \\`,
    `  -H "Authorization: ${bearer(prefix)}"`,
  ].join('\n');
}

export function embeddingsSnippet(prefix?: string, model = 'MODEL_ALIAS'): string {
  return [
    `curl ${window.location.origin}/v1/embeddings \\`,
    `  -H "Authorization: ${bearer(prefix)}" \\`,
    '  -H "content-type: application/json" \\',
    `  -d '{"model":"${model}","input":"hello world"}'`,
  ].join('\n');
}
