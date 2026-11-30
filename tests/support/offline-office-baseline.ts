import { readFileSync } from 'node:fs';
import { parseDataset } from '../../scripts/ai/dataset.ts';
import { inputFor } from '../../scripts/ai/evaluate.ts';
import { recordedProvider, sha256 } from '../../scripts/ai/providers.ts';

export function historicalOfficeBaseline() {
  const raw = readFileSync(new URL('../../fixtures/ai/aiit-synthetic-v1.json', import.meta.url));
  const inputs = parseDataset(JSON.parse(raw.toString())).cases.filter(row => row.split === 'heldout').map(row => inputFor(row));
  const recording = JSON.parse(readFileSync(new URL('../../fixtures/ai/office-repair-baseline-v1.json', import.meta.url),'utf8'));
  return recordedProvider(recording,sha256(raw),'heldout',inputs).provider;
}
