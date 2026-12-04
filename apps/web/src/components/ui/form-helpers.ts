/**
 * @nexus/web - DOM Event & Form Validation Helpers
 * Avoids requiring global DOM lib inside monorepo root tsc while preserving strict TypeScript safety
 */

export function readTargetValue(target: unknown): string {
  if (typeof target === 'object' && target !== null && 'value' in target) {
    const val = (target as { readonly value?: unknown }).value;
    return typeof val === 'string' ? val : '';
  }
  return '';
}

export function isTargetFormValid(target: unknown): boolean {
  if (
    typeof target === 'object' &&
    target !== null &&
    'checkValidity' in target &&
    typeof (target as { readonly checkValidity?: unknown }).checkValidity === 'function'
  ) {
    return Boolean((target as { checkValidity(): boolean }).checkValidity());
  }
  return true;
}
