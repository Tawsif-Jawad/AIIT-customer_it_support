-- Secure Terminal Integration & Autonomous Execution Persistence Tables
CREATE TABLE "ManagedDevice" (
  "id" TEXT NOT NULL DEFAULT (uuid_generate_v4())::text,
  "hostname" TEXT NOT NULL,
  "displayName" TEXT NOT NULL,
  "platform" TEXT NOT NULL,
  "osVersion" TEXT NOT NULL,
  "arch" TEXT NOT NULL,
  "sbuId" TEXT NOT NULL,
  "assignedUserId" TEXT,
  "assetId" TEXT,
  "status" TEXT NOT NULL DEFAULT 'ONLINE',
  "capabilities" JSONB NOT NULL,
  "agentVersion" TEXT NOT NULL,
  "credentialId" TEXT NOT NULL,
  "credentialHash" TEXT NOT NULL,
  "credentialExpiresAt" TIMESTAMPTZ(6),
  "signingKeyId" TEXT NOT NULL,
  "lastHeartbeatAt" TIMESTAMPTZ(6),
  "lastIpAddress" TEXT,
  "enrolledById" TEXT NOT NULL,
  "enrolledAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revokedAt" TIMESTAMPTZ(6),
  "revokedReason" TEXT,
  "emergencyStopped" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ManagedDevice_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ManagedDevice_credentialId_key" ON "ManagedDevice"("credentialId");
CREATE INDEX "ManagedDevice_sbuId_status_idx" ON "ManagedDevice"("sbuId", "status");
CREATE INDEX "ManagedDevice_assignedUserId_idx" ON "ManagedDevice"("assignedUserId");

CREATE TABLE "DeviceEnrollmentToken" (
  "id" TEXT NOT NULL DEFAULT (uuid_generate_v4())::text,
  "tokenHash" TEXT NOT NULL,
  "expectedHostname" TEXT NOT NULL,
  "platform" TEXT NOT NULL,
  "sbuId" TEXT NOT NULL,
  "assignedUserId" TEXT,
  "assetId" TEXT,
  "issuedById" TEXT NOT NULL,
  "expiresAt" TIMESTAMPTZ(6) NOT NULL,
  "consumedAt" TIMESTAMPTZ(6),
  "consumedByDeviceId" TEXT,
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DeviceEnrollmentToken_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DeviceEnrollmentToken_tokenHash_key" ON "DeviceEnrollmentToken"("tokenHash");

CREATE TABLE "TerminalExecutionJob" (
  "id" TEXT NOT NULL DEFAULT (uuid_generate_v4())::text,
  "idempotencyKey" TEXT NOT NULL,
  "ticketId" TEXT,
  "deviceId" TEXT NOT NULL,
  "sbuId" TEXT NOT NULL,
  "requestedById" TEXT NOT NULL,
  "requestedByRole" "RoleName" NOT NULL,
  "executionMode" TEXT NOT NULL,
  "commandId" TEXT NOT NULL,
  "commandVersion" TEXT NOT NULL,
  "commandName" TEXT NOT NULL,
  "riskLevel" TEXT NOT NULL,
  "parameters" JSONB NOT NULL,
  "parametersHash" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'QUEUED',
  "approvalId" TEXT,
  "policyDecision" TEXT NOT NULL,
  "policyReason" TEXT NOT NULL,
  "attempts" JSONB NOT NULL DEFAULT '[]',
  "verification" JSONB,
  "rollbackStatus" TEXT NOT NULL DEFAULT 'NOT_APPLICABLE',
  "rollbackNotes" TEXT,
  "exitCode" INTEGER,
  "stdoutPreview" TEXT NOT NULL DEFAULT '',
  "stderrPreview" TEXT NOT NULL DEFAULT '',
  "durationMs" INTEGER,
  "dispatchedEnvelope" JSONB,
  "cancelRequestedAt" TIMESTAMPTZ(6),
  "cancelRequestedById" TEXT,
  "startedAt" TIMESTAMPTZ(6),
  "finishedAt" TIMESTAMPTZ(6),
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TerminalExecutionJob_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TerminalExecutionJob_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "ManagedDevice"("id") ON DELETE NO ACTION ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX "TerminalExecutionJob_idempotencyKey_key" ON "TerminalExecutionJob"("idempotencyKey");
CREATE UNIQUE INDEX "TerminalExecutionJob_approvalId_key" ON "TerminalExecutionJob"("approvalId");
CREATE INDEX "TerminalExecutionJob_deviceId_status_createdAt_idx" ON "TerminalExecutionJob"("deviceId", "status", "createdAt");
CREATE INDEX "TerminalExecutionJob_ticketId_createdAt_idx" ON "TerminalExecutionJob"("ticketId", "createdAt");

CREATE TABLE "TerminalSystemPolicyState" (
  "id" TEXT NOT NULL DEFAULT 'singleton',
  "emergencyStopActive" BOOLEAN NOT NULL DEFAULT false,
  "emergencyStopActivatedAt" TIMESTAMPTZ(6),
  "emergencyStopActivatedById" TEXT,
  "emergencyStopReason" TEXT,
  "maintenanceModeCEnabled" BOOLEAN NOT NULL DEFAULT false,
  "aiAutoLowRiskEnabled" BOOLEAN NOT NULL DEFAULT true,
  "aiAutoMediumRepairPolicyEnabled" BOOLEAN NOT NULL DEFAULT false,
  "maxConcurrentJobsPerDevice" INTEGER NOT NULL DEFAULT 1,
  "maxConcurrentJobsGlobal" INTEGER NOT NULL DEFAULT 8,
  "maxOutputBytes" INTEGER NOT NULL DEFAULT 65536,
  "heartbeatStaleMs" INTEGER NOT NULL DEFAULT 45000,
  "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TerminalSystemPolicyState_pkey" PRIMARY KEY ("id")
);
