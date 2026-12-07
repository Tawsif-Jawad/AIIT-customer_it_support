/**
 * Builds the tuned AIIT local model with `ollama create` from infra/ollama/.
 *   npm run ai:build-local-model              -> aiit-support:3b from qwen2.5:3b (8 GB RAM)
 *   npm run ai:build-local-model -- --server  -> aiit-support:7b from qwen2.5:7b (16 GB+ servers)
 * Talks only to the local Ollama daemon. The base model must already be pulled (`ollama pull qwen2.5:3b`).
 * Never runs under NODE_ENV=test.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

export function buildPlan(argv: string[]) {
  const server = argv.includes('--server');
  return {
    name: server ? 'aiit-support:7b' : 'aiit-support:3b',
    base: server ? 'qwen2.5:7b' : 'qwen2.5:3b',
    modelfile: path.join('infra', 'ollama', server ? 'Modelfile.aiit-server-7b' : 'Modelfile.aiit-3b'),
  };
}

if (import.meta.main) {
  if (process.env.NODE_ENV === 'test') { console.error('FAIL LIVE_MODEL_BUILD_DISABLED_IN_TEST'); process.exit(1); }
  const plan = buildPlan(process.argv.slice(2));
  const env = { ...process.env, OLLAMA_HOST: '127.0.0.1:11434' };
  try {
    execFileSync('ollama', ['show', plan.base], { env, stdio: 'ignore' });
  } catch {
    console.error(`FAIL base model ${plan.base} is not available locally. Run: ollama pull ${plan.base}`);
    process.exit(1);
  }
  execFileSync('ollama', ['create', plan.name, '-f', plan.modelfile], { env, stdio: 'inherit' });
  console.log(`Built ${plan.name} from ${plan.base}. Use it with AIIT_LOCAL_LLM_MODEL=${plan.name}`);
}
