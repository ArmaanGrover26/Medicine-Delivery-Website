'use strict';

const pool = require('../db');
const { retrieve } = require('../rag/retriever');

const FORM_WORDS = new Set([
  'tab', 'tablet', 'tablets', 'cap', 'capsule', 'capsules',
  'syp', 'syrup', 'susp', 'suspension', 'inj', 'injection',
  'drop', 'drops', 'cream', 'gel', 'ointment', 'lotion',
  'powder', 'sachet', 'strip', 'bottle', 'pack', 'mg', 'ml', 'mcg', 'gm', 'g',
]);

function normalizeText(text = '') {
  return String(text)
    .toLowerCase()
    .replace(/(\d+)\s*(mg|ml|mcg|gm|g|iu|%)/gi, '$1$2')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTokens(text = '') {
  return normalizeText(text)
    .split(' ')
    .filter((token) => token.length >= 2 && !FORM_WORDS.has(token));
}

function scoreCandidate(queryStr, strengthStr, product) {
  const normQuery = normalizeText(queryStr);
  const normProd = normalizeText(product.name);
  if (!normQuery || !normProd) return 0;

  // Exact match
  if (normProd === normQuery || normProd.includes(normQuery) || normQuery.includes(normProd)) {
    return 0.96;
  }

  const queryTokens = extractTokens(queryStr);
  const prodTokens = extractTokens(product.name);
  if (queryTokens.length === 0 || prodTokens.length === 0) return 0;

  // Primary drug name token (first meaningful word >= 3 chars)
  const primaryQueryToken = queryTokens.find((t) => t.length >= 3 && !/^\d/.test(t));
  const prodTokenSet = new Set(prodTokens);

  let overlap = 0;
  for (const t of queryTokens) {
    if (prodTokenSet.has(t) || prodTokens.some((pt) => pt.length >= 4 && t.length >= 4 && (pt.includes(t) || t.includes(pt)))) {
      overlap++;
    }
  }

  if (overlap === 0) return 0;

  let score = overlap / Math.max(queryTokens.length, prodTokens.length);

  // Boost when primary active word matches strongly
  if (primaryQueryToken && prodTokens.some((pt) => pt === primaryQueryToken || pt.startsWith(primaryQueryToken))) {
    score += 0.35;
  }

  // Strength match bonus / mismatch penalty
  const normStrength = normalizeText(strengthStr);
  if (normStrength) {
    if (normProd.includes(normStrength)) {
      score += 0.15;
    } else if (/\d+(mg|ml|mcg)/.test(normProd)) {
      score -= 0.1;
    }
  }

  return Math.min(0.95, Math.max(0, score));
}

function findBestCatalogMatch(extractedMed, products) {
  const rawQuery = `${extractedMed.rawName || ''} ${extractedMed.strength || ''}`.trim();
  const genericQuery = `${extractedMed.genericName || ''} ${extractedMed.strength || ''}`.trim();

  let bestExact = { product: null, score: 0 };
  let bestGeneric = { product: null, score: 0 };

  for (const product of products) {
    const rawScore = scoreCandidate(rawQuery, extractedMed.strength, product);
    if (rawScore > bestExact.score) {
      bestExact = { product, score: rawScore };
    }

    if (genericQuery) {
      const genericScore = scoreCandidate(genericQuery, extractedMed.strength, product);
      // Also check product description for generic ingredient name
      const normGenericName = normalizeText(extractedMed.genericName);
      const descMatch =
        normGenericName.length >= 4 &&
        normalizeText(product.description || '').includes(normGenericName)
          ? 0.62
          : 0;
      const combinedGeneric = Math.max(genericScore, descMatch);
      if (combinedGeneric > bestGeneric.score) {
        bestGeneric = { product, score: combinedGeneric };
      }
    }
  }

  if (bestExact.score >= 0.55) {
    return {
      matched: true,
      matchType: 'exact',
      matchScore: Number(bestExact.score.toFixed(2)),
      product: bestExact.product,
    };
  }

  if (bestGeneric.score >= 0.55) {
    return {
      matched: true,
      matchType: 'generic_equivalent',
      matchScore: Number(bestGeneric.score.toFixed(2)),
      product: bestGeneric.product,
    };
  }

  return {
    matched: false,
    matchType: 'unmatched',
    matchScore: 0,
    product: null,
  };
}

function findAlternatives(product, products) {
  if (!product) return [];
  return products
    .filter(
      (p) =>
        p.id !== product.id &&
        p.units_available > 0 &&
        p.status !== 'Out of Stock' &&
        (p.subcategory && product.subcategory
          ? p.subcategory === product.subcategory
          : p.category === product.category)
    )
    .slice(0, 3);
}

/**
 * Matches Gemini-extracted medicines against live PostgreSQL inventory
 * and enriches the prescription summary with RAG knowledge citations.
 *
 * @param {Array} extractedMedicines
 * @param {Array<string>} possibleConditions
 */
async function matchMedicinesToCatalog(extractedMedicines = [], possibleConditions = []) {
  const { rows: activeProducts } = await pool.query(`
    SELECT
      id, name, category, subcategory, price, original_price,
      discount, description, image, manufacturer, units_available,
      rx_required, dosage, side_effects, precautions, status
    FROM products
    WHERE is_active = TRUE
  `);

  const matchedItems = [];
  const unmatchedItems = [];

  for (let i = 0; i < extractedMedicines.length; i++) {
    const med = extractedMedicines[i];
    const match = findBestCatalogMatch(med, activeProducts);

    if (match.matched && match.product) {
      const p = match.product;
      const inStock = Number(p.units_available) > 0 && p.status !== 'Out of Stock';
      const alternatives = inStock ? [] : findAlternatives(p, activeProducts);

      matchedItems.push({
        itemKey: `rx-med-${i}`,
        extracted: med,
        matchType: match.matchType,
        matchScore: match.matchScore,
        inStock,
        product: p,
        alternatives,
      });
    } else {
      unmatchedItems.push({
        itemKey: `rx-unmatched-${i}`,
        extracted: med,
        matchType: 'unmatched',
        matchScore: 0,
        inStock: false,
        product: null,
        alternatives: [],
      });
    }
  }

  // Best-effort RAG knowledge enrichment for condition & medicine insights
  let ragSources = [];
  try {
    const queryParts = [
      ...possibleConditions.slice(0, 2),
      ...matchedItems.slice(0, 3).map((m) => m.product.name),
    ].filter(Boolean);

    if (queryParts.length > 0 && process.env.GEMINI_API_KEY) {
      const chunks = await retrieve(queryParts.join(' '), { topK: 4 });
      const seen = new Set();
      ragSources = chunks
        .filter((c) => {
          if (seen.has(c.source_name)) return false;
          seen.add(c.source_name);
          return true;
        })
        .map((c) => ({
          name: c.source_name,
          type: c.source_type,
          category: c.category,
          excerpt: c.content.slice(0, 240),
        }));
    }
  } catch (err) {
    console.warn('[Prescription RAG] Skipping RAG enrichment:', err.message);
  }

  return {
    matchedItems,
    unmatchedItems,
    ragSources,
  };
}

module.exports = {
  matchMedicinesToCatalog,
};
