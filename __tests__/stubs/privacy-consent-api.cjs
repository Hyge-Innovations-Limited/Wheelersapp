// Stand-in for @/lib/api's getPrivacyConsent: the answer (or a throw) is set on globalThis by the test.
module.exports = {
  getPrivacyConsent: async () => {
    const next = globalThis.__privacyConsent;
    globalThis.__privacyConsentCalls = (globalThis.__privacyConsentCalls ?? 0) + 1;
    if (next instanceof Error) throw next;
    return { privacyConsent: next };
  },
};
