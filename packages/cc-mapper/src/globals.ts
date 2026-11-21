/**
 * Browser globals the mapper reads or exposes on window.
 * Lives with the mapper (not mapper-core) because it points at mapper-api.
 */
import type { ServerFieldMapping } from '@cc/mapper-core/types';

declare global {
  interface Window {
    _ccServerFieldMappings?: ServerFieldMapping[];
    ccResolveChoiceToOption?: typeof import('./mapper-api.ts').resolveChoiceToOption;
    ccDecideConditionalChoice?: typeof import('./mapper-api.ts').decideConditionalChoice;
    ccLLM?: {
      call: (opts: Record<string, unknown>) => Promise<{ error?: unknown; text?: string }>;
      parseJSON: (text: string | undefined) => Record<string, string> | null;
    };
  }
}

export {};
