/**
 * Builds the tuned AIIT local model with `ollama create` from infra/ollama/.
 *   npm run ai:build-local-model              -> aiit-support:3b from qwen2.5:3b (8 GB RAM)
 *   npm run ai:build-local-model -- --server  -> aiit-support:7b from qwen2.5:7b (16 GB+ servers)
 *   npm run ai:build-local-model -- --brain   -> aiit-brain:3b from ml/aiit-brain/models/aiit-brain-3b-q4_k_m.gguf
 *   npm run ai:build-local-model -- --brain --server -> aiit-brain:7b from the 7b GGUF
 * Talks only to the local Ollama daemon. The base model must already be pulled (`ollama pull qwen2.5:3b`).
 * Never runs under NODE_ENV=test.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

export function buildPlan(argv: string[]) {
  const server = argv.includes('--server');
  if (argv.includes('--brain')) {
    const tier = server ? '7b' : '3b';
    return {
      name: `aiit-brain:${tier}`,
      base: path.join('ml', 'aiit-brain', 'models', `aiit-brain-${tier}-q4_k_m.gguf`),
      modelfile: path.join('infra', 'ollama', `Modelfile.aiit-brain-${tier}`),
    };
  }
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
  if (plan.base.endsWith('.gguf')) {
    if (!existsSync(plan.base)) {
      console.error(`FAIL ${plan.base} not found. Download it from Google Drive (see ml/aiit-brain/README.md) and put it there.`);
      process.exit(1);
    }
  } else {
    try {
      execFileSync('ollama', ['show', plan.base], { env, stdio: 'ignore' });
    } catch {
      console.error(`FAIL base model ${plan.base} is not available locally. Run: ollama pull ${plan.base}`);
      process.exit(1);
    }
  }
  execFileSync('ollama', ['create', plan.name, '-f', plan.modelfile], { env, stdio: 'inherit' });
  console.log(`Built ${plan.name} from ${plan.base}. Use it with AIIT_LOCAL_LLM_MODEL=${plan.name}`);
}
