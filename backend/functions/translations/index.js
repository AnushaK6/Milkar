const { ok, err, getUserId, translateText, runBudgeted } = require('/opt/nodejs/utils');

// POST /translate        { text, targetLanguage, sourceLanguage? }
// POST /translate/batch  { texts: string[], targetLanguage, sourceLanguage? }
// Same chain as content translation: cache → Amazon Translate → Bedrock →
// MyMemory → original. Used for UI labels, which are cached per language.
exports.handler = async (event) => {
  // Async invoke from another Lambda (withDeferredTranslations): fill the
  // translation cache for strings a fast read had to skip
  if (Array.isArray(event?.warm)) {
    let done = 0;
    await runBudgeted(event.warm.map((i) => async () => {
      await translateText(String(i.text || ''), i.targetLang, i.sourceLang || 'auto', i.hintLang);
      done += 1;
    }), { concurrency: 4, budgetMs: 25000 });
    return { warmed: done, of: event.warm.length };
  }

  const userId = getUserId(event);
  if (!userId) return err('Unauthorized', 401);

  const body = JSON.parse(event.body || '{}');
  const path = event.requestContext.http.path;
  const { targetLanguage, sourceLanguage } = body;
  if (!targetLanguage) return err('targetLanguage is required');

  try {
    if (path === '/translate/batch') {
      const texts = [...new Set((Array.isArray(body.texts) ? body.texts : []).map((t) => String(t).slice(0, 300)).filter(Boolean))].slice(0, 60);
      const translations = {};
      await runBudgeted(texts.map((t) => async () => {
        translations[t] = await translateText(t, targetLanguage, sourceLanguage || 'auto');
      }), { concurrency: 8, budgetMs: 20000 });
      return ok({ targetLanguage, translations });
    }

    const { text } = body;
    if (!text) return err('text is required');
    const translated = await translateText(text, targetLanguage, sourceLanguage || 'auto');
    return ok({ originalText: text, translatedText: translated, targetLanguage });
  } catch (e) {
    console.error('Translation error:', e);
    return err('Translation failed', 500);
  }
};
