/**
 * Merge one fill's field sync into the shared form_mappings document. Used by POST
 * /api/mappings/:formKey (in-page fill) and by the server pipeline after each run (#466 S38).
 * New rows with a profile key are 'agent' proposals, never trusted for planning
 * (src/mapping-trust.ts); rows the owner set (manual/confirmed) are not overwritten.
 */
/** `mappingOptionsToStore` from @cybercontrol/svc-mapping-core/persist-options, passed in so this module has no build-time dependency. */
export type OptionsToStore = (info: any, existing: any) => any;

export function mergeFieldSync(mappings: Record<string, any>, formKey: string, updates: Record<string, any> | null | undefined, meta: Record<string, any> | null | undefined, mappingOptionsToStore: OptionsToStore) {
  const today = new Date().toISOString().slice(0, 10);
  if (!mappings[formKey]) mappings[formKey] = {};
  if (meta) {
    mappings[formKey]._meta = { ...(mappings[formKey]._meta || {}), ...meta, lastSeen: today };
  }
  if (updates) {
    // Sources that a background sync must NOT overwrite (set by admin/owner review).
    const PROTECTED = new Set(['manual', 'confirmed']);
    const relationStrength = (rel) => {
      if (!rel || !rel.kind || rel.kind === 'unknown') return 0;
      if (rel.kind === 'identity') return 2;
      return 3;
    };
    for (const [semanticKey, info] of Object.entries(updates) as any) {
      const { profileKey, delta = {}, label, type, order, options,
              fillMode, rules, constantValue, fallback, relation, selector, source,
              locators, lastLocator, canonicalKey, catalogKey, section, dependsOn,
              humanGate, needsReview, transliterate, hidden, showWhen } = info;
      const existing = mappings[formKey][semanticKey];
      if (existing) {
        existing.fills = (existing.fills || 0) + (delta.fills || 0);
        existing.corrections = (existing.corrections || 0) + (delta.corrections || 0);
        const locked = PROTECTED.has(existing.source);
        // Never clear a learned profileKey with null from a weak fill sync.
        if (profileKey !== undefined && !locked) {
          if (profileKey || !existing.profileKey) existing.profileKey = profileKey;
        }
        // #302: persist relation, but do not downgrade identity/derive → unknown.
        if (relation !== undefined && relation !== null && !locked) {
          if (relationStrength(relation) >= relationStrength(existing.relation)) {
            existing.relation = relation;
          }
        }
        if (fillMode !== undefined && !locked) existing.fillMode = fillMode;
        if (rules !== undefined && !locked) existing.rules = rules;
        if (constantValue !== undefined && !locked) existing.constantValue = constantValue;
        if (fallback !== undefined && !locked) existing.fallback = fallback;
        if (locators !== undefined && !locked) existing.locators = locators;
        if (lastLocator !== undefined && !locked) existing.lastLocator = lastLocator;
        if (canonicalKey !== undefined && !locked) existing.canonicalKey = canonicalKey;
        if (catalogKey !== undefined && !locked) existing.catalogKey = catalogKey;
        if (section !== undefined && !locked) existing.section = section;
        if (dependsOn !== undefined && !locked) existing.dependsOn = dependsOn;
        if (humanGate !== undefined && !locked) existing.humanGate = humanGate;
        if (needsReview !== undefined && !locked) existing.needsReview = needsReview;
        if (transliterate !== undefined && !locked) existing.transliterate = transliterate;
        if (hidden !== undefined && !locked) existing.hidden = hidden;
        if (showWhen !== undefined && !locked) existing.showWhen = showWhen;
        // Structural metadata (label/type/order/options) always refreshes from the live form
        if (label) existing.label = label;
        if (type) existing.type = type;
        if (order !== undefined) existing.order = order;
        if (options !== undefined || info.optionsDynamic || info.dependsOn) {
          existing.options = mappingOptionsToStore(info, existing);
        }
        if (selector && !locked) existing.selector = String(selector).slice(0, 300);
        // A sync never confirms a row: only the owner panel (PATCH) sets manual/confirmed (#466 S7).
        void source;
        existing.lastSeen = today;
      } else {
        mappings[formKey][semanticKey] = {
          profileKey: profileKey || null,
          relation: relation && typeof relation === 'object' ? relation : (profileKey ? { kind: 'unknown' } : null),
          label: label || null,
          type: type || 'text',
          order: order !== undefined ? order : null,
          options: mappingOptionsToStore(info, null),
          fillMode: fillMode || null,
          rules: rules || null,
          constantValue: constantValue !== undefined ? constantValue : null,
          fallback: fallback !== undefined ? fallback : null,
          locators: locators || null,
          lastLocator: lastLocator || null,
          canonicalKey: canonicalKey || null,
          catalogKey: catalogKey || semanticKey,
          section: section || null,
          dependsOn: dependsOn || null,
          humanGate: humanGate || null,
          needsReview: !!needsReview,
          transliterate: !!transliterate,
          hidden: !!hidden,
          showWhen: showWhen || null,
          selector: selector ? String(selector).slice(0, 300) : null,
          fills: delta.fills || 0,
          corrections: delta.corrections || 0,
          lastSeen: today,
          // 'agent' = a proposal from a fill; never trusted for planning (src/mapping-trust.ts).
          source: profileKey ? 'agent' : 'seed',
        };
      }
    }
  }
  return mappings;
}
