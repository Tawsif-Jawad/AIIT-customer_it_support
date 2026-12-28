/**
 * Real device name fields an agent may report: OS hostname, hardware model and friendly OS name.
 * They are display text only, all optional (older agents do not send them), and never used for authorization.
 */
export interface DeviceIdentityFields {
  machineName?: string;
  hardwareModel?: string;
  osName?: string;
}

const maxLength = { machineName: 64, hardwareModel: 96, osName: 64 } as const;

/** One clean line: control, zero-width and text-direction characters removed, spaces collapsed, length capped. */
export function cleanDeviceText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.slice(0, 1024).replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ').replace(/\p{Cf}/gu, '').replace(/\s+/g, ' ').trim();
  return Array.from(text).slice(0, max).join('').trim() || undefined;
}

/** Keeps only the known fields that hold usable text. Used by the agent before sending and by the API before storing. */
export function cleanDeviceIdentity(raw: unknown): DeviceIdentityFields {
  const source = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const result: DeviceIdentityFields = {};
  for (const key of ['machineName', 'hardwareModel', 'osName'] as const) {
    const text = cleanDeviceText(source[key], maxLength[key]);
    if (text) result[key] = text;
  }
  return result;
}
