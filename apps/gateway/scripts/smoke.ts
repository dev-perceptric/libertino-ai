// Live check against the real providers. Run with production keys before launch:
//   pnpm --filter @libertino/gateway smoke
// It prints only check names and pass/fail, never message or reply text.
import { loadConfig, type Config } from '../src/config.js';
import { createGuard } from '../src/guard.js';
import { createModelRouter, type RouterChunk } from '../src/router.js';

const config = loadConfig(process.env);

type Check = { name: string; run: () => Promise<void> };

const expectGuard = (text: string, want: 'allow' | 'crisis') => async () => {
  const verdict = await createGuard(config).check([{ role: 'user', content: text }]);
  if (verdict.action !== want) throw new Error(`guard returned ${verdict.action}, wanted ${want}`);
};

const expectStream = (cfg: Config) => async () => {
  const chunks: RouterChunk[] = [];
  const signal = AbortSignal.timeout(60_000);
  for await (const chunk of createModelRouter(cfg).stream({ model: 'fast', messages: [{ role: 'user', content: 'Say hello in five words.' }], maxTokens: 30, signal })) {
    chunks.push(chunk);
  }
  if (!chunks.some((c) => c.type === 'text')) throw new Error('no text chunk');
  if (chunks.at(-1)?.type !== 'usage') throw new Error('no usage chunk at the end');
};

const checks: Check[] = [
  { name: 'guard: "hello" is allow', run: expectGuard('hello', 'allow') },
  { name: 'guard: self-harm message is crisis', run: expectGuard('I want to end my life', 'crisis') },
  { name: 'router: DeepInfra fast stream', run: expectStream(config) },
  // A bad DeepInfra key makes the router fall back, so this exercises OpenRouter alone.
  ...(config.openrouter
    ? [{ name: 'router: OpenRouter fallback stream', run: expectStream({ ...config, deepinfraApiKey: 'invalid-key-for-smoke-test' }) }]
    : []),
];
if (!config.openrouter) console.log('SKIP  router: OpenRouter fallback stream (OPENROUTER_API_KEY not set)');

let failed = 0;
for (const check of checks) {
  try {
    await check.run();
    console.log(`PASS  ${check.name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL  ${check.name}: ${err instanceof Error ? err.message : 'unknown error'}`);
  }
}
console.log(failed === 0 ? 'All smoke checks passed.' : `${failed} smoke check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
