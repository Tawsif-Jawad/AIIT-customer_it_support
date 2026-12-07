/**
 * Bilingual symptom lexicon: maps Bangla-script and romanized Bangla ("Banglish") symptom
 * words to canonical English support terms. Used for retrieval query expansion and for the
 * deterministic advisor, so "net kaj korche na" or "ইন্টারনেট চলছে না" reach the same
 * knowledge and policy paths as "internet not working".
 */
export const symptomLexicon: Record<string, readonly string[]> = {
  internet: ['ইন্টারনেট', 'নেট', 'internet', 'net', 'online'],
  wifi: ['ওয়াইফাই', 'ওয়াই-ফাই', 'ওয়াইফাই', 'wifi', 'wi-fi', 'wireless'],
  network: ['নেটওয়ার্ক', 'নেটওয়ার্ক', 'network', 'lan', 'cable'],
  dns: ['ডিএনএস', 'dns'],
  vpn: ['ভিপিএন', 'vpn'],
  email: ['ইমেইল', 'ই-মেইল', 'মেইল', 'email', 'e-mail', 'mail'],
  outlook: ['আউটলুক', 'outlook'],
  printer: ['প্রিন্টার', 'প্রিন্ট', 'printer', 'print', 'printing'],
  password: ['পাসওয়ার্ড', 'পাসওয়ার্ড', 'password', 'pass'],
  account: ['অ্যাকাউন্ট', 'একাউন্ট', 'account', 'login', 'log-in', 'signin'],
  locked: ['লক', 'locked', 'lock'],
  slow: ['ধীর', 'স্লো', 'slow', 'dhire', 'dhir'],
  disk: ['ডিস্ক', 'স্টোরেজ', 'জায়গা', 'disk', 'storage', 'space', 'jayga', 'jaiga'],
  laptop: ['ল্যাপটপ', 'কম্পিউটার', 'পিসি', 'laptop', 'computer', 'pc'],
  screen: ['স্ক্রিন', 'screen', 'display', 'monitor'],
  broken: ['ভাঙা', 'ভেঙে', 'broken', 'bhanga', 'venge', 'bhenge'],
  error: ['ত্রুটি', 'এরর', 'error', 'eror'],
  // Negated "works": "kaj korche na", "চলছে না", "hocche na"
  'not working': ['কাজ করছে না', 'চলছে না', 'হচ্ছে না', 'কাজ করে না', 'kaj korche na', 'kaj kore na', 'kaj korchena',
    'cholche na', 'cholchena', 'hocche na', 'hochhe na', 'hoche na', 'hocchena', 'not working', 'doesnt work', "doesn't work"],
  'not sending': ['যাচ্ছে না', 'jacche na', 'jacchena', 'jay na'],
  'not receiving': ['আসছে না', 'asche na', 'aschena', 'ashe na'],
  'cannot connect': ['connect hocche na', 'connect hoy na', 'কানেক্ট হচ্ছে না', 'সংযোগ হচ্ছে না', 'cannot connect', "can't connect"],
  forgot: ['ভুলে গেছি', 'bhule gechi', 'vule gechi', 'forgot', 'forgotten'],
  urgent: ['জরুরি', 'joruri', 'urgent', 'asap'],
  'whole office': ['পুরো অফিস', 'সবার', 'puro office', 'shobar', 'sobar', 'everyone', 'whole office', 'entire office'],
};

/** Canonical English terms implied by the text (Bangla, Banglish or English). */
export function canonicalSymptomTerms(text: string): string[] {
  const lower = text.toLowerCase().normalize('NFC');
  const found: string[] = [];
  for (const [canonical, variants] of Object.entries(symptomLexicon)) {
    if (variants.some(variant => {
      const needle = variant.toLowerCase().normalize('NFC');
      if (/^[a-z' -]+$/.test(needle)) return new RegExp(`(?:^|[^a-z])${needle.replace(/[-']/g, m => '\\' + m)}(?:$|[^a-z])`).test(lower);
      return lower.includes(needle);
    })) found.push(canonical);
  }
  return found;
}

/** Appends canonical English terms so English-keyed rules and retrieval also see them. */
export function withCanonicalSymptoms(text: string): string {
  const terms = canonicalSymptomTerms(text).filter(term => !text.toLowerCase().includes(term));
  return terms.length ? `${text}\n[symptoms: ${terms.join(', ')}]` : text;
}
