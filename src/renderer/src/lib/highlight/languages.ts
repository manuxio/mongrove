/** Languages the code highlighter knows (JSON tab, Query code). */
export const CODE_LANGUAGES = [
  'shell',
  'javascript',
  'python',
  'php',
  'csharp',
  'java',
  'rust',
  'go',
  'c',
  'cpp'
] as const
export type CodeLanguage = (typeof CODE_LANGUAGES)[number]
