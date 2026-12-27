// Model discovery does not always include capabilities. Only offer controls
// for explicit metadata or recognized model families, never by substring.
const levels = ['low', 'medium', 'high'];

export function reasoningProfile(provider, model) {
  if (!provider || !model) return null;
  const name = model.toLowerCase().split('/').pop();
  const id = name
    .replace(/:\w+$/, '').replace(/-(?:\d{4}-?\d{2}-?\d{2}|latest)$/, '');
  const anthropic = provider.apiType === 'anthropic';
  const profile = (kind, canDisable = true, efforts = levels) => ({
    kind, canDisable, efforts,
    defaultEffort: efforts.includes('medium') ? 'medium' : efforts[0]
  });

  if (anthropic) {
    const claude = id.replace(/\./g, '-');
    if (/^claude-(opus-4-[678]|sonnet-4-6|opus-5|sonnet-5|haiku-5-5)$/.test(claude)) {
      return profile('adaptive');
    }
    if (/^claude-((opus|sonnet)-5-[56]|(fable|mythos)-5(-[12])?)$/.test(claude)) {
      return profile('adaptive', false);
    }
    if (/^claude-(3-7-sonnet|sonnet-4(-[05])?|opus-4(-[015])?|haiku-4-5)$/.test(claude)) {
      return profile('budget');
    }
    return null;
  }

  const meta = provider.modelReasoning?.[model];
  if (meta && typeof meta === 'object') {
    const allowed = meta.supported_efforts;
    const efforts = allowed === null ? levels : levels.filter(l => Array.isArray(allowed) && allowed.includes(l));
    if (!efforts.length && meta.mandatory) return null;
    const result = profile('router', !meta.mandatory, efforts);
    if (efforts.includes(meta.default_effort)) result.defaultEffort = meta.default_effort;
    return result;
  }
  const router = /^https?:\/\/openrouter\.ai\//i.test(provider.baseUrl);
  const kind = router ? 'router' : 'openai';
  if (/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]):11434(\/|$)/i.test(provider.baseUrl)) {
    if (/^qwen3(:(latest|0\.6b|1\.7b|4b|8b|14b|30b|32b|235b))?$/.test(name)) {
      return profile('ollama-toggle', true, []);
    }
    if (/^gpt-oss(:(latest|20b|120b))?$/.test(name)) return profile('openai', false);
  }
  if (/^gpt-5\.[1245](-mini|-nano)?$/.test(id)) return profile(kind);
  if (/^gpt-6(\.[23])?-astra$|^gpt-6\.[12]-sol$/.test(id)) return profile(kind, false);
  if (/^(o1|o3(-mini)?|o4-mini|gpt-5(-mini|-nano)?|gpt-oss-(20b|120b))$/.test(id)) {
    return profile(kind, false);
  }
  if (/^deepseek-v4(\.\d+)?-(flash|pro)$/.test(id)) {
    return profile(router ? 'router' : 'deepseek', true, ['low', 'high']);
  }
  return null;
}

export function reasoningPreference(provider, model, preferences) {
  const profile = reasoningProfile(provider, model);
  if (!profile) return null;
  const key = JSON.stringify([provider.id, model]);
  const saved = preferences?.[key];
  const mode = saved?.mode === 'on' || (saved?.mode === 'off' && profile.canDisable)
    ? saved.mode : 'auto';
  const effort = profile.efforts.includes(saved?.effort) ? saved.effort : profile.defaultEffort;
  return { ...profile, key, mode, effort };
}

export function applyReasoning(payload, preference) {
  if (!preference || preference.mode === 'auto') return;
  const { kind, mode, effort } = preference;
  const off = mode === 'off';
  switch (kind) {
    case 'ollama-toggle':
      payload.reasoning_effort = off ? 'none' : 'medium';
      break;
    case 'openai':
      payload.reasoning_effort = off ? 'none' : effort;
      break;
    case 'router':
      payload.reasoning = off ? { enabled: false } : effort ? { effort } : { enabled: true };
      break;
    case 'deepseek':
      payload.thinking = { type: off ? 'disabled' : 'enabled' };
      if (!off) payload.reasoning_effort = effort;
      break;
    case 'adaptive':
      payload.thinking = { type: off ? 'disabled' : 'adaptive' };
      if (!off) payload.output_config = { effort };
      break;
    case 'budget': {
      const budget = { low: 1024, medium: 2048, high: 4096 }[effort];
      payload.thinking = off ? { type: 'disabled' } : { type: 'enabled', budget_tokens: budget };
      if (!off) payload.max_tokens += budget;
      break;
    }
  }
}
