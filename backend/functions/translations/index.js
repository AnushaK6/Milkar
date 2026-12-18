const { ok, err, getUserId, translateText } = require('/opt/nodejs/utils');

exports.handler = async (event) => {
  const userId = getUserId(event);
  if (!userId) return err('Unauthorized', 401);

  const body = JSON.parse(event.body || '{}');
  const { text, targetLanguage, sourceLanguage } = body;
  if (!text || !targetLanguage) return err('text and targetLanguage are required');

  try {
    const translated = await translateText(text, targetLanguage, sourceLanguage || 'auto');
    return ok({ originalText: text, translatedText: translated, targetLanguage });
  } catch (e) {
    console.error('Translation error:', e);
    return err('Translation failed', 500);
  }
};
