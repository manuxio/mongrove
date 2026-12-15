/** Languages the code highlighter knows (JSON tab, Query code). */
export const CODE_LANGUAGES = ['shell', 'javascript', 'python', 'php'] as const
export type CodeLanguage = (typeof CODE_LANGUAGES)[number]
