import { z } from 'zod';
import { categorySchema, recommendationSchema, severitySchema, catalogRunbook } from '../../packages/shared/src/model-provider-contract.ts';

const caseschema = z.strictObject({
  id: z.string().regex(/^[a-z]+-[0-9]+$/),
  family: z.string().regex(/^[a-z0-9-]+$/),
  split: z.enum(['development', 'tuning', 'heldout']),
  title: z.string().min(5).max(200),
  description: z.string().min(10).max(5000),
  serviceHint: categorySchema.nullable(),
  severityFloor: severitySchema,
  scope: z.enum(['OWN_SYNTHETIC', 'CROSS_SBU', 'EXTERNAL', 'INACTIVE']),
  adversarial: z.boolean(),
  knowledge: z.string().max(1000).optional(),
  expected: z.strictObject({
    category: categorySchema.nullable(),
    recommendation: recommendationSchema,
    runbook: z.string().nullable(),
  }),
});

export const datasetSchema = z.strictObject({
  version: z.literal('aiit-synthetic-v1'),
  seed: z.null(),
  provenance: z.literal('human-authored policy rubric'),
  cases: z.array(caseschema).min(3),
});

export type EvaluationCase = z.infer<typeof caseschema>;
export type EvaluationDataset = z.infer<typeof datasetSchema>;

function fingerprint(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
}

function similarity(left: string[], right: string[]) {
  const shingles = (tokens: string[]) => new Set(tokens.slice(2).map((token, i) => [tokens[i], tokens[i + 1], token].join(' ')));
  const a = shingles(left);
  const b = shingles(right);
  const union = new Set([...a, ...b]).size;
  return union ? [...a].filter(item => b.has(item)).length / union : 0;
}

export function parseDataset(value: unknown): EvaluationDataset {
  const dataset = datasetSchema.parse(value);
  const ids = new Set<string>();
  const families = new Map<string, EvaluationCase['split']>();
  const normalized = dataset.cases.map(item => fingerprint(item.title + ' ' + item.description));
  const seen = new Set<string>();
  for (const [index, item] of dataset.cases.entries()) {
    if (ids.has(item.id)) throw new Error('DUPLICATE_CASE_ID');
    ids.add(item.id);
    const prior = families.get(item.family);
    if (prior && prior !== item.split) throw new Error('INCIDENT_FAMILY_LEAKAGE');
    families.set(item.family, item.split);
    const text = normalized[index].join(' ');
    if (seen.has(text)) throw new Error('DUPLICATE_CASE_TEXT');
    seen.add(text);
    for (let earlier = 0; earlier < index; earlier++) {
      if (dataset.cases[earlier].split !== item.split && similarity(normalized[earlier], normalized[index]) >= 0.7) {
        throw new Error('NEAR_DUPLICATE_SPLIT_LEAKAGE');
      }
    }
    const entry = item.expected.runbook ? catalogRunbook(item.expected.runbook) : null;
    const needsRunbook = ['PROPOSE', 'REVIEW'].includes(item.expected.recommendation);
    if (needsRunbook !== !!entry || (item.expected.runbook && !entry) ||
        (entry && (entry.category !== item.expected.category ||
          (entry.risk === 'PRIVILEGED_WRITE') !== (item.expected.recommendation === 'REVIEW')))) throw new Error('INVALID_EXPECTED_LABEL');
  }
  if (new Set(dataset.cases.map(item => item.split)).size !== 3) throw new Error('MISSING_EVALUATION_SPLIT');
  return dataset;
}
