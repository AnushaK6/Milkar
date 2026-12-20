import { useEffect, useRef } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import { api } from '../lib/api';
import { UI_STRINGS, HINDI_STRINGS } from '../lib/i18n';

// Whole-app UI translation. Instead of wrapping every label in t(), this
// watches the rendered DOM and swaps English UI text (text nodes, placeholders,
// tooltips, aria-labels, toasts) for the viewer's language. Translations come
// from the same chain as content — Amazon Translate → Bedrock → free MT —
// through POST /translate/batch, cached per language on the server (DynamoDB)
// and on this device (localStorage), so each string is translated once.
//
// Only strings containing Latin letters are considered (content already in the
// viewer's script is left alone). Anything inside [data-notranslate] or
// [translate="no"] — names, original-language text, codes — is skipped.

const ATTRS = ['placeholder', 'title', 'aria-label'] as const;
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE', 'TEXTAREA', 'INPUT']);
const LATIN = /[A-Za-z]{2,}/;
const NOT_PROSE = /^(https?:\/\/|www\.|[\w.+-]+@[\w-]+\.)|^[A-Z0-9]{4,8}$|^[\d\s₹.,:%/+-]+$/;
const storeKey = (lang: string) => `milkar.ui-auto.${lang}.v1`;

// Short, ambiguous board labels where free MT guesses badly — hand-written Hindi wins.
const HINDI_EXTRA: Record<string, string> = {
  'Everything': 'सब', "I'm on": 'मैं जिन पर हूँ', 'I posted': 'मेरे पोस्ट', 'For you': 'आपके लिए',
  'Show all': 'सब देखें', 'Show less': 'कम दिखाएँ', 'Post a task': 'काम पोस्ट करें', 'Home': 'होम',
  'Review': 'जाँचें', 'Urgent': 'ज़रूरी', 'Call': 'कॉल', 'Email': 'ईमेल', 'Working on': 'अभी कर रहे हैं',
  'Finished': 'पूरे किए', 'Posted': 'पोस्ट किए', 'Kudos': 'शाबाशी', 'On now': 'अभी', 'Edit my profile': 'मेरी प्रोफ़ाइल बदलें',
  'Cancel this task': 'यह काम रद्द करें', 'Settle up': 'हिसाब चुकाएँ', 'Log spend': 'खर्च लिखें', 'Asked': 'माँगा', 'Spent': 'खर्च', 'Approved': 'मंज़ूर',
};

const seedFor = (lang: string): Record<string, string> => {
  const seed: Record<string, string> = {};
  try { Object.assign(seed, JSON.parse(localStorage.getItem(storeKey(lang)) || '{}')); } catch { /* ignore */ }
  if (lang === 'hi') {
    for (const [k, en] of Object.entries(UI_STRINGS)) seed[en] = HINDI_STRINGS[k as keyof typeof HINDI_STRINGS];
    Object.assign(seed, HINDI_EXTRA);
  }
  return seed;
};

const skipped = (el: Element | null): boolean => {
  if (!el) return true;
  if (SKIP_TAGS.has(el.tagName)) return true;
  return !!el.closest('[data-notranslate],[translate="no"],[contenteditable="true"]');
};

const candidate = (s: string) => {
  const t = s.trim();
  return t.length > 1 && t.length <= 300 && LATIN.test(t) && !NOT_PROSE.test(t);
};

export function AutoTranslate() {
  const { lang } = useLanguage();
  const state = useRef({
    lang: 'en',
    cache: {} as Record<string, string>,
    failed: new Set<string>(),
    inflight: new Set<string>(),
    queue: new Set<string>(),
    timer: 0 as number,
    // what we wrote, so React's own updates can be told apart from ours
    written: new WeakMap<Node, string>(),
    textOrig: new Map<Text, string>(),
    attrOrig: new Map<Element, Partial<Record<(typeof ATTRS)[number], string>>>(),
  });

  useEffect(() => {
    const S = state.current;
    S.lang = lang;
    S.cache = lang === 'en' ? {} : seedFor(lang);
    S.failed.clear();
    document.documentElement.lang = lang;

    const persist = () => {
      if (lang === 'en') return;
      try { localStorage.setItem(storeKey(lang), JSON.stringify(S.cache)); } catch { /* quota */ }
    };

    const lookup = (src: string): string | null => {
      const key = src.trim();
      if (S.lang === 'en' || !candidate(key)) return null;
      const hit = S.cache[key];
      if (hit) return src.replace(key, hit); // keep surrounding whitespace
      if (!S.failed.has(key) && !S.inflight.has(key)) { S.queue.add(key); schedule(); }
      return null;
    };

    const applyText = (node: Text) => {
      const parent = node.parentElement;
      if (skipped(parent)) return;
      const current = node.nodeValue || '';
      if (S.written.get(node) === current) return; // our own write
      // React changed it (or first sight): this is the new English source
      S.textOrig.set(node, current);
      const tr = lookup(current);
      if (tr && tr !== current) { S.written.set(node, tr); node.nodeValue = tr; }
    };

    const applyAttrs = (el: Element) => {
      if (skipped(el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' ? el.parentElement : el)) return;
      for (const a of ATTRS) {
        const v = el.getAttribute(a);
        if (!v) continue;
        const orig = S.attrOrig.get(el) || {};
        if (orig[a] !== undefined && S.written.get(el) === `${a}:${v}`) continue;
        orig[a] = v;
        S.attrOrig.set(el, orig);
        const tr = lookup(v);
        if (tr && tr !== v) { S.written.set(el, `${a}:${tr}`); el.setAttribute(a, tr); }
      }
    };

    const walk = (root: Node) => {
      if (root.nodeType === Node.TEXT_NODE) { applyText(root as Text); return; }
      if (root.nodeType !== Node.ELEMENT_NODE) return;
      const el = root as Element;
      if (skipped(el) && el !== document.body) return;
      applyAttrs(el);
      const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
        acceptNode: (n) => (n.nodeType === Node.ELEMENT_NODE && skipped(n as Element) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
      });
      for (let n = tw.nextNode(); n; n = tw.nextNode()) {
        if (n.nodeType === Node.TEXT_NODE) applyText(n as Text); else applyAttrs(n as Element);
      }
    };

    const restoreAll = () => {
      for (const [node, orig] of S.textOrig) {
        if (!node.isConnected) { S.textOrig.delete(node); continue; }
        if (node.nodeValue !== orig) { S.written.set(node, orig); node.nodeValue = orig; }
      }
      for (const [el, orig] of S.attrOrig) {
        if (!el.isConnected) { S.attrOrig.delete(el); continue; }
        for (const [a, v] of Object.entries(orig)) if (v !== undefined) el.setAttribute(a, v);
      }
    };

    async function flush() {
      S.timer = 0;
      const batch = [...S.queue].slice(0, 60);
      batch.forEach((k) => { S.queue.delete(k); S.inflight.add(k); });
      if (!batch.length) return;
      const forLang = S.lang;
      try {
        const r = await api.post<{ translations: Record<string, string> }>('/translate/batch', { texts: batch, targetLanguage: forLang, sourceLanguage: 'en' });
        if (forLang !== S.lang) return;
        for (const k of batch) {
          const v = r.translations?.[k];
          if (v && v.trim() !== k) S.cache[k] = v; else S.failed.add(k);
        }
        persist();
        walk(document.body);
      } catch {
        batch.forEach((k) => S.failed.add(k));
      } finally {
        batch.forEach((k) => S.inflight.delete(k));
        if (S.queue.size) schedule();
      }
    }
    function schedule() {
      if (!S.timer) S.timer = window.setTimeout(flush, 150);
    }

    if (lang === 'en') { restoreAll(); return; }
    // Re-run from English sources, then keep up with React's changes
    restoreAll();
    walk(document.body);

    const obs = new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.type === 'characterData') applyText(m.target as Text);
        else if (m.type === 'attributes') applyAttrs(m.target as Element);
        else m.addedNodes.forEach((n) => walk(n));
      }
    });
    obs.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [...ATTRS] });
    return () => { obs.disconnect(); if (S.timer) window.clearTimeout(S.timer); S.timer = 0; };
  }, [lang]);

  return null;
}
