// Search keys for the admin page's patient search. They are kept beside each patient's copied profile
// (the extra field `find` on the patients collection) so search can use indexes:
//   find.mobile  the last 10 digits of the mobile and WhatsApp numbers ('+91 98765 43210' -> '9876543210')
//   find.name    the name's words in capitals ('Raj  kumar.S' -> ['RAJ', 'KUMAR', 'S'])
// Pure functions, shared by the sync module (src/sync/modules.js) and the one-off fill (src/admin/cli.js).

export function mobileKey(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : null;
}

export function nameWords(name) {
  const words = String(name ?? '').toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  return [...new Set(words)];
}

export function patientFind(data) {
  const mobile = [...new Set([mobileKey(data?.mobile), mobileKey(data?.whatsApp)].filter(Boolean))];
  return { mobile, name: nameWords(data?.name) };
}

// The extra fields of a patients record, in the order the sync module writes them (the change hash
// depends on the order).
export function patientExtras(data, dead) {
  return { uhid: String(data?.uhid ?? '').trim(), dead: dead === true || dead === 1, find: patientFind(data) };
}

// What the person typed into the search box -> a Mongo filter on the patients collection, or an error.
// Name search: every word typed must start a word of the name ("raj kum" finds "RAJ KUMAR S").
export function nameQuery(text) {
  const words = nameWords(text);
  if (!words.length) return { error: 'Type a name.' };
  if (!words.some((w) => w.length >= 3)) return { error: 'Type at least 3 letters of one part of the name.' };
  if (words.length > 5) return { error: 'Type at most 5 parts of the name.' };
  // Longest word first: the index is used for the first one, so it narrows the search most.
  const sorted = [...words].sort((a, b) => b.length - a.length);
  return { filter: { 'find.name': { $all: sorted.map((w) => new RegExp(`^${w}`)) } } };
}

export function mobileQuery(text) {
  const key = mobileKey(text);
  if (!key) return { error: 'Type the 10-digit mobile number.' };
  return { filter: { 'find.mobile': key } };
}
