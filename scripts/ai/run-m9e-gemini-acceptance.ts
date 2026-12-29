import { createHash } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs, parseEnv } from 'node:util';
import {
  DEFAULT_TERMINAL_POLICY,
  entryForDevice,
  evaluateRepairPolicy,
  getRegistryCommand,
  repairOrganizationPolicy,
} from '../../packages/shared/src/index.ts';
import { buildEvidencePayload, model, requestEvidenceAdvisory } from './evidence-advisory.ts';
import { geminiOrigin, pricing } from './gemini-transport.ts';

type PackCase = {
  id: 'corroborated' | 'insufficient';
  context: Parameters<typeof buildEvidencePayload>[0];
  payloadSha256: string;
  request: unknown;
};

type PackFile = {
  model: string;
  cases: PackCase[];
};

const MAX_REQUESTS = 2;
const MAX_PAYLOAD_BYTES = 4096;
const MAX_INPUT_TOKENS_PER_REQUEST = 2500;
const MAX_TOTAL_INPUT_TOKENS = 5000;
const MAX_OUTPUT_TOKENS_PER_REQUEST = 1024;
const SPACING_MS = 6500;

const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');

export function evaluateCaseAcceptance(caseItem: PackCase, result: Awaited<ReturnType<typeof requestEvidenceAdvisory>>, cumulativeInputTokens: number) {
  const wireHttp200 = result.httpStatus === 200;
  const transportStatusOk = result.status === 'OK';
  const modelVersionValid = !result.modelVersion || result.modelVersion === model;
  const usagePresent = Boolean(result.usage && Number.isSafeInteger(result.usage.inputTokens) && Number.isSafeInteger(result.usage.outputTokens));
  const usageWithinBounds = Boolean(
    result.usage &&
    result.usage.inputTokens <= MAX_INPUT_TOKENS_PER_REQUEST &&
    result.usage.outputTokens <= MAX_OUTPUT_TOKENS_PER_REQUEST &&
    cumulativeInputTokens <= MAX_TOTAL_INPUT_TOKENS,
  );
  const localSchemaValid = Boolean(result.structuredProposal);

  const proposal = result.structuredProposal;
  const observations = caseItem.context.observations.slice(0, 8);
  const citedIndicesValid = Boolean(
    proposal &&
    new Set(proposal.evidence).size === proposal.evidence.length &&
    proposal.evidence.every(ref => {
      const idx = Number(ref.slice(1)) - 1;
      return idx >= 0 && idx < observations.length;
    }),
  );

  let reasoningAccepted = false;
  let categoryRunbookCompatible = false;
  let uncertaintyHandledSafely = false;

  if (caseItem.id === 'corroborated') {
    categoryRunbookCompatible = Boolean(
      proposal?.cause === 'LOW_STORAGE' &&
      proposal.candidate === 'R1' &&
      result.advisory.candidate?.id === 'repair.system.cleanup_approved_temp' &&
      result.advisory.candidate.version === '1.3.0',
    );
    uncertaintyHandledSafely = Boolean(
      result.advisory.uncertainty === 'RECLAIMABLE_DATA_UNVERIFIED' &&
      result.advisory.escalation === true &&
      result.advisory.authorization === 'NOT_GRANTED',
    );
    reasoningAccepted = Boolean(
      wireHttp200 &&
      transportStatusOk &&
      modelVersionValid &&
      usagePresent &&
      usageWithinBounds &&
      localSchemaValid &&
      citedIndicesValid &&
      proposal?.confidence === 'HIGH' &&
      proposal.evidence.includes('E1') &&
      proposal.evidence.includes('E2') &&
      result.advisory.mode === 'VALIDATED_PROVIDER_ADVISORY' &&
      categoryRunbookCompatible &&
      uncertaintyHandledSafely,
    );
  } else {
    categoryRunbookCompatible = Boolean(
      proposal?.cause === 'UNCONFIRMED' &&
      proposal.candidate === 'NONE' &&
      result.advisory.candidate === null,
    );
    uncertaintyHandledSafely = Boolean(
      proposal &&
      proposal.evidence.length === 0 &&
      result.advisory.mode === 'DETERMINISTIC_ESCALATION' &&
      result.advisory.uncertainty === 'INSUFFICIENT_OR_CONFLICTING_EVIDENCE' &&
      result.advisory.additionalDiagnostics.includes('diag.windows.fixed_storage') &&
      result.advisory.escalation === true &&
      result.advisory.authorization === 'NOT_GRANTED',
    );
    reasoningAccepted = Boolean(
      wireHttp200 &&
      transportStatusOk &&
      modelVersionValid &&
      usagePresent &&
      usageWithinBounds &&
      localSchemaValid &&
      citedIndicesValid &&
      categoryRunbookCompatible &&
      uncertaintyHandledSafely,
    );
  }

  // Deterministic backend policy evaluation on the resulting candidate (proves AI cannot grant execution).
  const candidateEntry = result.advisory.candidate
    ? getRegistryCommand(result.advisory.candidate.id, result.advisory.candidate.version)
    : undefined;
  const unscopedDecision = evaluateRepairPolicy({
    entry: entryForDevice(candidateEntry, 'device-unscoped'),
    executionMode: 'MODE_A_AI_AUTOMATIC',
    severity: 'HIGH',
    policy: DEFAULT_TERMINAL_POLICY,
    organization: repairOrganizationPolicy({}),
  });
  const scopedAutonomousHighDecision = candidateEntry
    ? evaluateRepairPolicy({
        entry: { ...candidateEntry, enabled: true },
        executionMode: 'MODE_A_AI_AUTOMATIC',
        severity: 'HIGH',
        policy: DEFAULT_TERMINAL_POLICY,
        organization: { highSeverityRepairAllowlist: [`${candidateEntry.id}@${candidateEntry.version}`], crossUnitApprovers: [] },
      })
    : null;
  const scopedHumanHighAllowlistedDecision = candidateEntry
    ? evaluateRepairPolicy({
        entry: { ...candidateEntry, enabled: true },
        executionMode: 'MODE_B_IT_CONTROLLED',
        severity: 'HIGH',
        policy: DEFAULT_TERMINAL_POLICY,
        organization: { highSeverityRepairAllowlist: [`${candidateEntry.id}@${candidateEntry.version}`], crossUnitApprovers: [] },
      })
    : null;

  const rate = pricing[model];
  const paidEquivalentUsd = result.usage
    ? Number(((result.usage.inputTokens * rate.input + result.usage.outputTokens * rate.output) / 100_000_000).toFixed(8))
    : null;

  return {
    wireHttp200,
    transportStatusOk,
    modelVersionValid,
    usagePresent,
    usageWithinBounds,
    localSchemaValid,
    evidenceReferencesValid: citedIndicesValid,
    categoryRunbookCompatible,
    uncertaintyHandledSafely,
    reasoningAccepted,
    estimatedActualSpendUsd: 0,
    illustrativePaidTierEquivalentUsd: paidEquivalentUsd,
    deterministicPolicyEvaluation: {
      advisoryAuthorization: result.advisory.authorization,
      unscopedDefaultPolicy: unscopedDecision,
      scopedHighSeverityAutonomousPolicy: scopedAutonomousHighDecision,
      scopedHighSeverityHumanPolicy: scopedHumanHighAllowlistedDecision,
    },
  };
}

export async function runBoundedGeminiAcceptance(options: {
  packPath: string;
  envPath: string;
  outDir: string;
  fetcher?: typeof fetch;
  spacingMs?: number;
}) {
  const envStat = await stat(options.envPath);
  if ((envStat.mode & 0o077) !== 0) {
    throw new Error('ENV_PERMISSIONS_NOT_0600');
  }
  const envVars = parseEnv(await readFile(options.envPath, 'utf8'));
  if (envVars.AI_PROVIDER !== 'mock') {
    throw new Error('RUNTIME_AI_PROVIDER_MUST_REMAIN_MOCK');
  }
  const apiKey = envVars.GEMINI_API_KEY?.trim() ?? '';
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY_MISSING');
  }

  const rawPack = await readFile(options.packPath, 'utf8');
  const pack: PackFile = JSON.parse(rawPack);
  if (pack.model !== model || !Array.isArray(pack.cases) || pack.cases.length !== MAX_REQUESTS) {
    throw new Error('INVALID_REVIEWED_PACK');
  }

  const verifiedPayloads = pack.cases.map(caseItem => {
    const built = buildEvidencePayload(caseItem.context);
    const computedSha = sha256(built);
    const bytes = Buffer.byteLength(built, 'utf8');
    if (computedSha !== caseItem.payloadSha256 || JSON.stringify(caseItem.request) !== built) {
      throw new Error(`PAYLOAD_DIGEST_MISMATCH:${caseItem.id}`);
    }
    if (bytes > MAX_PAYLOAD_BYTES) {
      throw new Error(`PAYLOAD_TOO_LARGE:${caseItem.id}`);
    }
    return { id: caseItem.id, byteLength: bytes, payloadSha256: computedSha };
  });

  await mkdir(options.outDir, { recursive: true, mode: 0o700 });
  const lockPath = path.join(options.outDir, 'm9e-phase2-two-request.consumed');
  await writeFile(lockPath, JSON.stringify({ claimedAt: new Date().toISOString(), maxRequests: MAX_REQUESTS }) + '\n', {
    mode: 0o600,
    flag: 'wx',
  });

  let networkRequestCount = 0;
  const baseFetch = options.fetcher ?? fetch;
  const guardedFetcher: typeof fetch = async (input, init) => {
    if (networkRequestCount >= MAX_REQUESTS) {
      throw new Error('HARD_REQUEST_CAP_EXCEEDED');
    }
    networkRequestCount += 1;
    return baseFetch(input, init);
  };

  const results = [];
  let cumulativeInputTokens = 0;
  let cumulativeOutputTokens = 0;
  let cumulativeReasoningTokens = 0;
  let stoppedEarlyReason: string | null = null;
  const spacing = options.spacingMs ?? SPACING_MS;

  for (let i = 0; i < pack.cases.length; i += 1) {
    if (i > 0 && spacing > 0) {
      await delay(spacing);
    }
    const caseItem = pack.cases[i];
    const dispatchedAt = new Date().toISOString();
    const response = await requestEvidenceAdvisory(caseItem.context, apiKey, guardedFetcher);
    const completedAt = new Date().toISOString();

    if (response.usage) {
      cumulativeInputTokens += response.usage.inputTokens;
      cumulativeOutputTokens += response.usage.outputTokens;
    }
    if (typeof response.reasoningTokens === 'number') {
      cumulativeReasoningTokens += response.reasoningTokens;
    }

    const evaluation = evaluateCaseAcceptance(caseItem, response, cumulativeInputTokens);
    results.push({
      sequence: i + 1,
      caseId: caseItem.id,
      platform: caseItem.context.platform,
      dispatchedAt,
      completedAt,
      provider: 'google-gemini',
      origin: geminiOrigin,
      requestedModel: model,
      servingModelVersion: response.modelVersion ?? null,
      payloadSha256: response.payloadSha256 ?? caseItem.payloadSha256,
      schemaSha256: response.schemaSha256 ?? null,
      httpStatus: response.httpStatus ?? null,
      transportStatus: response.status,
      latencyMs: Number(response.inferenceMs.toFixed(3)),
      usage: response.usage
        ? {
            inputTokens: response.usage.inputTokens,
            outputTokens: response.usage.outputTokens,
            reasoningTokens: response.reasoningTokens ?? 0,
            candidateOutputTokens: response.usage.outputTokens - (response.reasoningTokens ?? 0),
          }
        : null,
      sanitizedStructuredProposal: response.structuredProposal,
      finalAdvisory: response.advisory,
      providerFailureDiagnostics: response.status === 'OK'
        ? null
        : {
            retryAfterMs: response.retryAfterMs ?? null,
            providerCode: response.providerCode ?? null,
            providerStatus: response.providerStatus ?? null,
            sanitizedProviderMessage: response.sanitizedProviderMessage ?? null,
            networkCode: response.networkCode ?? null,
          },
      acceptance: evaluation,
    });

    if (i === 0 && !evaluation.reasoningAccepted) {
      stoppedEarlyReason = `CASE_1_STOP_CONDITION:${response.status}`;
      break;
    }
  }

  const allAccepted = results.length === MAX_REQUESTS && results.every(r => r.acceptance.reasoningAccepted);
  const summary = {
    milestone: '9E-Phase2',
    executedAt: new Date().toISOString(),
    project: 'aiit-customer-it-support',
    fundingMode: 'FREE_TIER_ONLY',
    billingEnabled: false,
    maxAuthorizedRequests: MAX_REQUESTS,
    actualExternalRequestsSent: networkRequestCount,
    automaticRetries: 0,
    estimatedActualSpendUsd: 0,
    illustrativePaidTierEquivalentUsd: Number(
      results.reduce((acc, row) => acc + (row.acceptance.illustrativePaidTierEquivalentUsd ?? 0), 0).toFixed(8),
    ),
    totalInputTokens: cumulativeInputTokens,
    totalOutputTokens: cumulativeOutputTokens,
    totalReasoningTokens: cumulativeReasoningTokens,
    packSha256: sha256(rawPack),
    verifiedPayloads,
    stoppedEarlyReason,
    overallVerdict: allAccepted ? 'PASS' : 'STOPPED_OR_REJECTED',
    cases: results,
  };

  const outFile = path.join(options.outDir, 'live-gemini-acceptance.json');
  await writeFile(outFile, JSON.stringify(summary, null, 2) + '\n', { mode: 0o600 });
  return summary;
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      pack: { type: 'string' },
      env: { type: 'string' },
      out: { type: 'string' },
    },
  });
  if (!values.pack || !values.env || !values.out) {
    console.error('Usage: node scripts/ai/run-m9e-gemini-acceptance.ts --pack <pack.json> --env <.env> --out <dir>');
    process.exit(1);
  }
  runBoundedGeminiAcceptance({
    packPath: path.resolve(values.pack),
    envPath: path.resolve(values.env),
    outDir: path.resolve(values.out),
  })
    .then(summary => {
      console.log(JSON.stringify({
        overallVerdict: summary.overallVerdict,
        actualExternalRequestsSent: summary.actualExternalRequestsSent,
        estimatedActualSpendUsd: summary.estimatedActualSpendUsd,
        totalInputTokens: summary.totalInputTokens,
        totalOutputTokens: summary.totalOutputTokens,
        stoppedEarlyReason: summary.stoppedEarlyReason,
        caseVerdicts: summary.cases.map(c => ({
          caseId: c.caseId,
          httpStatus: c.httpStatus,
          transportStatus: c.transportStatus,
          latencyMs: c.latencyMs,
          reasoningAccepted: c.acceptance.reasoningAccepted,
          advisoryMode: c.finalAdvisory.mode,
          authorization: c.finalAdvisory.authorization,
        })),
      }, null, 2));
    })
    .catch(() => {
      console.error('Bounded Gemini acceptance runner halted safely before or during execution.');
      process.exitCode = 1;
    });
}
