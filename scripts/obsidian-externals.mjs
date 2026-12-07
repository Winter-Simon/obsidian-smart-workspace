// Only modules supplied by Obsidian. Bundle language grammars but share the
// EditorState and EditorView instances with the host.
export const obsidianExternals = [
  'obsidian', 'electron',
  ...['autocomplete','collab','commands','language','lint','search','state','view'].map(name => '@codemirror/' + name),
  ...['common','highlight','lr'].map(name => '@lezer/' + name),
];
