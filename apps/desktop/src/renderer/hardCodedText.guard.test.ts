/**
 * Text a person reads comes from the text catalogue (`packages/ui/src/i18n/en/`), never from the
 * screen's own source: a screen listed here holds no words between its tags and none in the
 * attributes a person reads or hears. Add a file here once its last hard-coded text is gone.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const root = import.meta.dirname;

/** The screens that are held to the catalogue, relative to the renderer folder. */
const FILES = ['screens/Reports.tsx'];

/** Attributes whose value a person reads or hears. */
const SPOKEN = new Set(['aria-label', 'title', 'placeholder', 'alt', 'label', 'view']);

const hasWords = (text: string) => /[A-Za-z]{2,}/.test(text);

/** The hard-coded texts of a TSX source, as `line: text`. */
function hardCodedText(source: string, name = 'file.tsx'): string[] {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const add = (node: ts.Node, text: string) => {
    const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
    found.push(`${String(line + 1)}: ${text.trim().replace(/\s+/g, ' ')}`);
  };
  const literal = (node: ts.Node): string | null => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
    if (ts.isTemplateExpression(node))
      return [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join(' ');
    return null;
  };
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node) && hasWords(node.text)) add(node, node.text);
    if (ts.isJsxExpression(node) && node.expression && !ts.isJsxAttribute(node.parent)) {
      // words written as a string between the tags: {'text'} or a template with words
      const text = literal(node.expression);
      if (text !== null && hasWords(text)) add(node, text);
    }
    if (ts.isJsxAttribute(node) && SPOKEN.has(node.name.getText(file)) && node.initializer) {
      const value = ts.isJsxExpression(node.initializer)
        ? node.initializer.expression
        : node.initializer;
      const text = value ? literal(value) : null;
      if (text !== null && hasWords(text)) add(node, `${node.name.getText(file)}="${text}"`);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe('text outside the catalogue', () => {
  it('is found between tags, in a string between tags and in a spoken attribute', () => {
    const source = [
      'const a = <h2>Issue register <span>{n} issues</span></h2>;',
      'const b = <p>{`${String(n)} graded`}</p>;',
      'const c = <ul aria-label="Delivered reports" className="rep-files" data-testid="x" />;',
      "const d = <NoProject view={'Reports'} />;",
    ].join('\n');
    expect(hardCodedText(source)).toEqual([
      '1: Issue register',
      '1: issues',
      '2: graded',
      '3: aria-label="Delivered reports"',
      '4: view="Reports"',
    ]);
  });

  it('lets the catalogue, data and markup through', () => {
    const source = [
      'const a = <h2 className="caps">{t(\'issues.register\')} <i>{count}</i></h2>;',
      'const b = <section aria-label={t(\'nav.reports\')} data-testid="register-report" />;',
      'const c = <span>{l.value} {l.label}</span>;',
      'const d = <Icon name="report" />;',
    ].join('\n');
    expect(hardCodedText(source)).toEqual([]);
  });

  for (const name of FILES)
    it(`${name} takes its text from the catalogue`, () => {
      expect(hardCodedText(readFileSync(join(root, name), 'utf8'), name)).toEqual([]);
    });
});
