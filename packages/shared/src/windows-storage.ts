export function parseWindowsVolumes(stdout: string): { mount: string; usedPercent: number; freePercent: number }[] {
  try {
    const rows: unknown = JSON.parse(stdout);
    if (!Array.isArray(rows) || !rows.length || rows.length > 26) return [];
    const seen = new Set<string>();
    const result = [];
    for (const row of rows) {
      if (!row || Object.keys(row).length !== 3 || typeof row.DeviceID !== 'string' ||
          !/^[A-Z]:$/.test(row.DeviceID) || seen.has(row.DeviceID) ||
          !Number.isSafeInteger(row.SizeMiB) || row.SizeMiB <= 0 || !Number.isSafeInteger(row.FreeMiB) ||
          row.FreeMiB < 0 || row.FreeMiB > row.SizeMiB) return [];
      seen.add(row.DeviceID);
      const freePercent = row.FreeMiB / row.SizeMiB * 100;
      result.push({ mount: row.DeviceID, freePercent, usedPercent: 100 - freePercent });
    }
    return result;
  } catch {
    return [];
  }
}
