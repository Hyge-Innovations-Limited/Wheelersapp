// Stand-in for @/lib/api: records POSTs on globalThis.
module.exports = { apiRequest: async (method, path, options) => { (globalThis.__apiCalls ??= []).push({ method, path, body: options.body }); } };
