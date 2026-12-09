/** File IDs are relative to the analyzed root. Only walked, existing files are overlaid. */
export interface SourceTextOptions {
  sourceTexts?: Readonly<Record<string, string>>;
}

export function sourceText(options: SourceTextOptions, fileId: string): string | undefined {
  return options.sourceTexts && Object.hasOwn(options.sourceTexts, fileId)
    ? options.sourceTexts[fileId] : undefined;
}
