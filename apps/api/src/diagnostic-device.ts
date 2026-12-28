/**
 * Which computer Ask AIIT and the device checks are about. Accounts decide roles and permissions only, never which computer
 * is diagnosed.
 *
 * 1. A browser pinned to an enrolled computer (opened by the AIIT app there: session activeDeviceId or the signed
 *    aiit_device_pin cookie) is about that computer, whoever is signed in, as long as the device is not revoked.
 * 2. Otherwise the browser says which operating system it runs on (X-AIIT-Client-Platform). Then the one online, non-revoked
 *    device with that operating system is used, whoever it is assigned to. With none, or with several (which one is this
 *    computer?), nothing is diagnosed: the person is asked to open the AIIT app on this computer.
 * 3. With no hint (an older page, a phone), the person's own devices are considered, as before.
 */
import type { ManagedDevice, SupportedPlatform, User } from '../../../packages/shared/src/index.ts';

export const CLIENT_PLATFORM_HEADER = 'x-aiit-client-platform';

/**
 * Matches no device. Used in place of a device id when the browser's computer has no online device, so that
 * `focusOnActiveDevice` gives an empty list rather than every device of the person.
 */
export const NO_DIAGNOSTIC_DEVICE = 'aiit:no-online-device-for-this-computer';

/** The operating system the browser reports, or null for anything else (phones, tablets, missing or unknown values). */
export function clientPlatformHint(value: unknown): SupportedPlatform | null {
  const text = Array.isArray(value) ? value[0] : value;
  return text === 'windows' || text === 'macos' || text === 'linux' ? text : null;
}

export interface DiagnosticFocus {
  /** A device id, NO_DIAGNOSTIC_DEVICE, or null for "all of the person's devices" (no hint). */
  deviceId: string | null;
  /** The session was opened from this device by the AIIT app. */
  pinned: boolean;
  /** Set when the browser's computer cannot be told: the operating system to ask the person to open AIIT on. */
  launchNeeded: SupportedPlatform | null;
  /** With launchNeeded: several online computers run this operating system, so the person must open AIIT on this one. */
  ambiguous?: boolean;
}

/**
 * Who asks about devices, and the computer in focus for them (pinned, or the one online computer on the browser's OS). The
 * focused computer is read whoever it is assigned to; any other device only when it is the viewer's own.
 */
export interface DeviceViewer { id: string; sbuId: string; focusedDeviceId?: string | null }

/**
 * The identity a device's telemetry must be bound to for this viewer: the device's own assignment for the focused computer
 * (null owner for an unassigned one), the viewer for a device of their own, else null (not readable).
 */
export function telemetryOwner(device: Pick<ManagedDevice, 'id' | 'assignedUserId' | 'sbuId'>, viewer: DeviceViewer): { id: string | null; sbuId: string } | null {
  if (viewer.focusedDeviceId && device.id === viewer.focusedDeviceId) return { id: device.assignedUserId ?? null, sbuId: device.sbuId };
  return device.assignedUserId === viewer.id && device.sbuId === viewer.sbuId ? { id: viewer.id, sbuId: viewer.sbuId } : null;
}

type FocusDevice = Pick<ManagedDevice, 'id' | 'platform' | 'assignedUserId' | 'sbuId' | 'status' | 'lastHeartbeatAt'>;

export function resolveDiagnosticDevice<T extends FocusDevice>(
  devices: readonly T[],
  _user: Pick<User, 'id' | 'sbuId'>,
  pinnedDeviceId: string | null,
  hint: SupportedPlatform | null,
  isOnline: (device: T) => boolean,
): DiagnosticFocus {
  // The caller has already checked that a pinned device exists and is not revoked; the account does not matter here.
  if (pinnedDeviceId) return { deviceId: pinnedDeviceId, pinned: true, launchNeeded: null };
  if (!hint) return { deviceId: null, pinned: false, launchNeeded: null };
  const online = devices.filter(device => device.status !== 'REVOKED' && device.platform === hint && isOnline(device));
  if (online.length === 1) return { deviceId: online[0]!.id, pinned: false, launchNeeded: null };
  return { deviceId: NO_DIAGNOSTIC_DEVICE, pinned: false, launchNeeded: hint, ...(online.length > 1 ? { ambiguous: true } : {}) };
}

const computerName: Record<SupportedPlatform, { en: string; bn: string; app: string }> = {
  windows: { en: 'this Windows PC', bn: 'এই উইন্ডোজ কম্পিউটারে', app: 'Click AIIT in the Start menu or on the desktop' },
  macos: { en: 'this Mac', bn: 'এই ম্যাকে', app: 'Open AIIT from the Dock, Applications or Spotlight' },
  linux: { en: 'this Linux computer', bn: 'এই লিনাক্স কম্পিউটারে', app: 'Start the AIIT agent on this computer' },
};

/** The answer when the browser's computer is not online in AIIT, or cannot be told apart: no diagnosis of another or an old device. */
export function launchNeededAnswer(platform: SupportedPlatform, language: 'en' | 'bn', ambiguous = false) {
  const name = computerName[platform];
  if (ambiguous) {
    return language === 'bn'
      ? { answer: `AIIT-এ এই ধরনের একাধিক কম্পিউটার অনলাইনে আছে, তাই এই ব্রাউজারটি কোন কম্পিউটারে চলছে তা আমি বুঝতে পারছি না। ${name.bn} AIIT অ্যাপটি একবার খুলুন: এটি এই পেজটিকে এই কম্পিউটারের সাথে যুক্ত করবে। তারপর আবার জিজ্ঞাসা করুন।`,
          confirmedFacts: ['একাধিক অনলাইন কম্পিউটার পাওয়া গেছে; এই কম্পিউটারটি এখনো যুক্ত হয়নি।'] }
      : { answer: `Several computers like ${name.en} are online in AIIT, so I can't tell which one this browser is on. ${name.app} once: it links this page to ${name.en}. Then ask again.`,
          confirmedFacts: [`Several online AIIT devices match ${name.en}; this browser is not linked to one yet.`] };
  }
  const answer = language === 'bn'
    ? `${name.bn} AIIT এজেন্ট এখন অনলাইনে নেই, তাই আমি এই কম্পিউটারটি পরীক্ষা করতে পারছি না। এই কম্পিউটারে AIIT অ্যাপটি খুলুন: এটি এজেন্ট চালু করবে এবং এই কম্পিউটারের সাথে যুক্ত হয়ে এই পেজটি খুলবে। পুরোনো বা অফলাইন কোনো ডিভাইসের তথ্য দিয়ে আমি উত্তর দেব না।`
    : `I can't see ${name.en} online in AIIT yet, so I won't diagnose an older or offline record in its place. ${name.app}: it starts the AIIT agent and opens this page connected to ${name.en}. Then ask again.`;
  return {
    answer,
    confirmedFacts: [language === 'bn' ? 'এই কম্পিউটারের জন্য কোনো অনলাইন AIIT ডিভাইস পাওয়া যায়নি।' : `No online AIIT device was found for ${name.en}.`],
  };
}
