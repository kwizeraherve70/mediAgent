import type { DirectoryDepartmentDto } from '@mediagent/shared';

import { normalize } from './guardrails/normalize';

export interface DepartmentMatch {
  departmentId: string;
  name: string;
  /** The hospital-written words that matched. */
  matched: string[];
}

const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Departments whose name or hospital-written keywords appear in the patient's message, as whole
 * words. Only the hospital's own words are used, so routing stays administrative (Invariant 5).
 */
export function matchDepartments(
  text: string,
  departments: DirectoryDepartmentDto[],
): DepartmentMatch[] {
  // Apostrophes split words: Kinyarwanda joins them ("w'amenyo" = of teeth).
  const message = ` ${normalize(text).replace(/[^\p{L}\p{N}-]+/gu, ' ')} `;
  return departments
    .map((d) => ({
      departmentId: d.id,
      name: d.name,
      matched: [d.name, ...d.serviceKeywords].filter((word) => {
        const w = normalize(word);
        return w.length > 1 && new RegExp(`[ ]${escape(w)}[ ]`).test(message);
      }),
    }))
    .filter((m) => m.matched.length > 0);
}
