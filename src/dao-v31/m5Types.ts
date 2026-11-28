import type { DaoResponseData } from '../contracts/dao-v31/index.ts';

export type ReplayResult = DaoResponseData<'runReplay'>;
export type Axes = NonNullable<ReplayResult['evaluation']>;
export type Snapshot = DaoResponseData<'createExperimentSnapshot'>;
export type ReplayPolicy = 'recorded-v1' | 'evidence-strict-v1';

export type ExperimentRecord = Readonly<{
  snapshot: Snapshot;
  sourceConsentVersion: number;
  sourceKey: string;
  requestHash: string;
  seal: string;
  projection: { authorizedEntities: number; authorizedEvents: number; comparisonHash: string };
}>;

export type ReplayRun = Readonly<{
  result: ReplayResult;
  throughSequence: number;
  sourceConsentVersion: number;
  seal: string;
  experimentId?: string;
  policy: ReplayPolicy;
}>;

export type Promotion = Readonly<{
  snapshot: Snapshot;
  evaluationRunId: string;
  approvalHash: string;
  policy: ReplayPolicy;
  consentVersion: number;
  stateVersion: number;
  promotedAt: string;
}>;
