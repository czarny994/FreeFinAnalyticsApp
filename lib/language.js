export function normalizeLanguage(value) {
  return value === 'en' ? 'en' : 'pl';
}

export function updateLanguagePreference(store, requestedLanguage, persist) {
  store.preferences.language = normalizeLanguage(requestedLanguage);
  persist();
  return store.preferences.language;
}
