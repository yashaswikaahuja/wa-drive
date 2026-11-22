/**
 * Resolve the field type from a PageSnapshot node.
 * Handles different node representations.
 *
 * @param {object} node
 * @returns {string}
 */
export function resolveFieldType(node: any) {
  // Direct field_type if present
  if (node.field_type) return node.field_type;

  // From widget descriptor
  if (node.widget) {
    if (node.widget.input_type) return node.widget.input_type;
    if (node.widget.widget_class) {
      const cls = node.widget.widget_class.toLowerCase();
      if (cls.includes('select') || cls.includes('dropdown')) return 'select';
      if (cls.includes('radio')) return 'radio';
      if (cls.includes('checkbox')) return 'checkbox';
      if (cls.includes('date')) return 'date';
      if (cls.includes('file') || cls.includes('upload')) return 'file';
      if (cls.includes('textarea')) return 'textarea';
    }
  }

  // From affordances
  const affordances = node.affordances || [];
  if (affordances.includes('select_one')) return 'select';
  if (affordances.includes('select_many')) return 'checkbox';
  if (affordances.includes('toggle')) return 'checkbox';
  if (affordances.includes('upload')) return 'file';
  if (affordances.includes('type_text')) return 'text';

  return 'text'; // default
}

/** Option display labels from a node, whatever shape the options have. */
export function optionLabels(node: any): string[] {
  const raw = node.options || node.allowed_values || [];
  if (!Array.isArray(raw)) return [];
  return raw
    .map((o: any) => (o && typeof o === 'object' ? (o.label ?? o.text ?? o.value) : o))
    .filter((v: any) => v !== undefined && v !== null && String(v).trim() !== '')
    .map((v: any) => String(v));
}
