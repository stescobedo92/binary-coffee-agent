export function providerName(id: string, name: string) {
  if (id === 'xai') return 'Grok · xAI'
  if (id === 'google') return 'Google · Gemini'
  return name
}

// Match the actual model first. Aggregators often host many different labs.
const families: [RegExp, string][] = [
  [/302[.-]?ai/, 'ai302'],
  [/github[ -]?copilot/, 'githubcopilot'],
  [/claude|anthropic/, 'claude'],
  [/gpt|openai|codex|^o[134](?:-|$)/, 'openai'],
  [/gemini|google-ai-studio/, 'gemini'],
  [/gemma/, 'gemma'],
  [/qwen|qwq|tongyi/, 'qwen'],
  [/deepseek/, 'deepseek'],
  [/mistral|codestral|mixtral|devstral/, 'mistral'],
  [/llama|meta-ai/, 'meta'],
  [/kimi|moonshot/, 'kimi'],
  [/glm|zhipu|z\.ai/, 'zai'],
  [/minimax/, 'minimax'],
  [/command-r|cohere/, 'cohere'],
  [/sonar|perplexity/, 'perplexity'],
  [/nemotron|nvidia/, 'nvidia'],
  [/doubao|seedance/, 'doubao'],
  [/grok|^x[.-]?ai$/, 'grok'],
]

export function identity(id: string, provider: string, family = ''): string {
  for (const value of [id.split('/').at(-1)!, family, provider, id]) {
    const match = families.find(([pattern]) => pattern.test(value.toLowerCase()))
    if (match) return match[1]
  }
  const slug = provider.toLowerCase().replace(/[^a-z0-9]/g, '')
  return slug || 'custom'
}
