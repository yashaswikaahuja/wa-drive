import './globals.ts';
export type * from '@cc/mapper-core/types';
export { FIELD_ALIASES, getFieldAliases, CcFieldAliases } from './field-aliases.ts';
export { normalizeIdent, labelPrimaryIdent, normChoice, aliasHitsIdent, optionText, optionTexts, fieldAtomHint, profileKeyAgreesWithField, CcFieldIdent } from '@cc/mapper-core/field-ident';
export { resolveChoiceToOption, CcResolveChoice } from './resolve-choice.ts';
export { decideConditionalChoice, CcDecideConditional } from './decide-conditional.ts';
export { tryMatch as tryMatchSpecial, isTwinField, isEducationRow, CcMatchSpecialFields } from './match-special-fields.ts';
export { tryMatch as tryMatchProfile, tryMatchNameParts, tryMatchDob, CcMatchProfileFields } from './match-profile-fields.ts';
export { applyAll, applyConditionalPost, applyTwinMirror, CcFuzzyPostPasses } from './fuzzy-post-passes.ts';
export { applySplitDob, parseDobParts, refusesDobSplit, isFullDateWidget, stripGeneratedWidgetIds } from '@cc/mapper-core/split-dob';
export {
  profileAtom,
  profileKeyCandidates,
  isCompoundAtom,
  looksLikePartField,
  shapeCompatible,
  normalizeRelation,
  relationStrength,
  applyRelation,
  induceRelation,
  materializeSavedRelations,
} from '@cc/mapper-core/mapping-relation';
export type {
  DobParts,
} from '@cc/mapper-core/split-dob';
export type {
  Relation,
  RelationProfile,
  SavedMappingEntry,
  FilledBySource,
} from '@cc/mapper-core/mapping-relation';
export { isAjaxFieldOptions, mappingOptionsToStore } from '@cc/mapper-core/persist-options';
export { fuzzyMatch, CcFuzzyMatch } from './fuzzy-match.ts';
export { aiMatch, CcAiMatch } from './ai-match.ts';
export {
  fuzzyMatch as facadeFuzzyMatch,
  aiMatch as facadeAiMatch,
  resolveChoiceToOption as facadeResolveChoiceToOption,
  decideConditionalChoice as facadeDecideConditionalChoice,
} from './mapper-api.ts';
