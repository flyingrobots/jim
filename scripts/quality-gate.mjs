import fs from 'node:fs';
import path from 'node:path';

import { countForbiddenSyntax, maxSourceLineLength, splitPhysicalLines } from './quality-gate/syntax-counts.mjs';

const ROOT = process.cwd();
const SOURCE_ROOT = path.join(ROOT, 'src');
// JavaScript specs share the file and line length limits with TypeScript sources.
const SPEC_ROOTS = [path.join(ROOT, 'spec'), path.join(ROOT, 'tests')];
const BASELINE_PATH = path.join(ROOT, 'quality-baseline.json');
const MAX_LINES_PER_FILE = 500;
const MAX_PARAMETERS_PER_FUNCTION = 5;
const MAX_RUNTIME_IMPORTS_PER_FILE = 12;
const MAX_FUNCTION_LINES = 35;
const MAX_CYCLOMATIC_COMPLEXITY = 8;
const MAX_NESTING_DEPTH = 4;
const MAX_STATEMENTS_PER_FUNCTION = 25;
const MAX_SOURCE_LINE_LENGTH = 160;
const JSON_FLAG = '--json';

function main() {
  const baseline = loadBaseline();
  const files = collectTypeScriptFiles(SOURCE_ROOT);
  const regressions = [];
  const debt = [];
  const improvements = [];

  for (const filePath of files) {
    const relativePath = toRepoPath(filePath);
    const sourceText = fs.readFileSync(filePath, 'utf8');
    const lineCount = physicalLineCount(sourceText);
    const counts = countForbiddenSyntax(relativePath, sourceText);

    checkMaxLines(relativePath, lineCount, baseline, regressions, debt, improvements);

    for (const key of ['any', 'unknown']) {
      recordCountRule({
        relativePath,
        rule: `no-${key}`,
        actual: counts[key],
        allowed: baseline.forbiddenTypeKeywords[relativePath]?.[key] ?? 0,
        cleanLimit: 0,
        regressions,
        debt,
        improvements,
      });
    }

    recordCountRule({
      relativePath,
      rule: 'no-enum',
      actual: counts.enum,
      allowed: baseline.enumDeclarations?.[relativePath] ?? 0,
      cleanLimit: 0,
      regressions,
      debt,
      improvements,
    });
    recordCountRule({
      relativePath,
      rule: 'no-throw-new-error',
      actual: counts.throwNewError,
      allowed: baseline.rawErrorThrows?.[relativePath] ?? 0,
      cleanLimit: 0,
      regressions,
      debt,
      improvements,
    });
    recordCountRule({
      relativePath,
      rule: 'no-type-assertion',
      actual: counts.typeAssertion,
      allowed: baseline.typeAssertions?.[relativePath] ?? 0,
      cleanLimit: 0,
      regressions,
      debt,
      improvements,
    });
    recordCountRule({
      relativePath,
      rule: 'max-parameters-5',
      actual: counts.maxParameterCount,
      allowed: baseline.maxParameters?.[relativePath] ?? MAX_PARAMETERS_PER_FUNCTION,
      cleanLimit: MAX_PARAMETERS_PER_FUNCTION,
      regressions,
      debt,
      improvements,
    });
    recordCountRule({
      relativePath,
      rule: 'no-boolean-parameter',
      actual: counts.booleanParameter,
      allowed: baseline.booleanParameters?.[relativePath] ?? 0,
      cleanLimit: 0,
      regressions,
      debt,
      improvements,
    });
    recordCountRule({
      relativePath,
      rule: 'no-anonymous-public-option-bag',
      actual: counts.anonymousPublicOptionBag,
      allowed: baseline.anonymousPublicOptionBags?.[relativePath] ?? 0,
      cleanLimit: 0,
      regressions,
      debt,
      improvements,
    });
    recordCountRule({
      relativePath,
      rule: 'max-imports-12',
      actual: counts.runtimeImportCount,
      allowed: baseline.runtimeImports?.[relativePath] ?? MAX_RUNTIME_IMPORTS_PER_FILE,
      cleanLimit: MAX_RUNTIME_IMPORTS_PER_FILE,
      regressions,
      debt,
      improvements,
    });
    recordCountRule({
      relativePath,
      rule: 'max-function-lines-35',
      actual: counts.maxFunctionLineCount,
      allowed: baseline.maxFunctionLines?.[relativePath] ?? MAX_FUNCTION_LINES,
      cleanLimit: MAX_FUNCTION_LINES,
      regressions,
      debt,
      improvements,
    });
    recordCountRule({
      relativePath,
      rule: 'complexity-8',
      actual: counts.maxCyclomaticComplexity,
      allowed: baseline.cyclomaticComplexity?.[relativePath] ?? MAX_CYCLOMATIC_COMPLEXITY,
      cleanLimit: MAX_CYCLOMATIC_COMPLEXITY,
      regressions,
      debt,
      improvements,
    });
    recordCountRule({
      relativePath,
      rule: 'max-depth-4',
      actual: counts.maxNestingDepth,
      allowed: baseline.maxDepth?.[relativePath] ?? MAX_NESTING_DEPTH,
      cleanLimit: MAX_NESTING_DEPTH,
      regressions,
      debt,
      improvements,
    });
    recordCountRule({
      relativePath,
      rule: 'max-statements-25',
      actual: counts.maxStatementCount,
      allowed: baseline.maxStatements?.[relativePath] ?? MAX_STATEMENTS_PER_FUNCTION,
      cleanLimit: MAX_STATEMENTS_PER_FUNCTION,
      regressions,
      debt,
      improvements,
    });
    checkLineLength(relativePath, counts.maxSourceLineLength, baseline, regressions, debt, improvements);
    recordCountRule({
      relativePath,
      rule: 'no-magic-comparison-literal',
      actual: counts.magicComparisonLiteral,
      allowed: baseline.magicComparisonLiterals?.[relativePath] ?? 0,
      cleanLimit: 0,
      regressions,
      debt,
      improvements,
    });
  }

  const specFiles = collectSpecFiles();
  for (const specPath of specFiles) {
    const relativeSpecPath = toRepoPath(specPath);
    const sourceText = fs.readFileSync(specPath, 'utf8');
    checkLineLength(relativeSpecPath, maxSourceLineLength(sourceText), baseline, regressions, debt, improvements);
    const specLineCount = physicalLineCount(sourceText);
    checkMaxLines(relativeSpecPath, specLineCount, baseline, regressions, debt, improvements);
  }

  const result = {
    ok: regressions.length === 0,
    enforcedRules: [
      'no-any',
      'no-unknown',
      'no-enum',
      'no-throw-new-error',
      'no-type-assertion',
      'max-parameters-5',
      'no-boolean-parameter',
      'no-anonymous-public-option-bag',
      'max-imports-12',
      'max-function-lines-35',
      'complexity-8',
      'max-depth-4',
      'max-statements-25',
      'max-line-length-160',
      'no-magic-comparison-literal',
      'max-lines-500',
    ],
    fileCount: files.length + specFiles.length,
    regressions,
    debt,
    improvements,
  };

  if (process.argv.includes(JSON_FLAG)) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    printHuman(result);
  }

  process.exitCode = result.ok ? 0 : 1;
}

function checkLineLength(relativePath, actual, baseline, regressions, debt, improvements) {
  recordCountRule({
    relativePath,
    rule: 'max-line-length-160',
    actual,
    allowed: baseline.maxLineLength?.[relativePath] ?? MAX_SOURCE_LINE_LENGTH,
    cleanLimit: MAX_SOURCE_LINE_LENGTH,
    regressions,
    debt,
    improvements,
  });
}

function recordCountRule(options) {
  if (options.actual > options.allowed) {
    options.regressions.push({
      file: options.relativePath,
      rule: options.rule,
      actual: options.actual,
      allowed: options.allowed,
    });
    return;
  }

  if (options.actual <= options.cleanLimit) {
    return;
  }

  options.debt.push({
    file: options.relativePath,
    rule: options.rule,
    actual: options.actual,
    allowed: options.allowed,
  });
  if (options.actual < options.allowed) {
    options.improvements.push(`${options.relativePath}: ${options.rule} improved ${options.allowed} -> ${options.actual}`);
  }
}

function loadBaseline() {
  if (!fs.existsSync(BASELINE_PATH)) {
    return {
      maxLines: {},
      forbiddenTypeKeywords: {},
      enumDeclarations: {},
      rawErrorThrows: {},
      typeAssertions: {},
      maxParameters: {},
      booleanParameters: {},
      anonymousPublicOptionBags: {},
      runtimeImports: {},
      maxFunctionLines: {},
      cyclomaticComplexity: {},
      maxDepth: {},
      maxStatements: {},
      maxLineLength: {},
      magicComparisonLiterals: {},
    };
  }

  return JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
}

function physicalLineCount(text) {
  const segments = splitPhysicalLines(text);
  return segments.at(-1) === '' ? segments.length - 1 : segments.length;
}

function checkMaxLines(relativePath, lineCount, baseline, regressions, debt, improvements) {
  const allowedLineCount = baseline.maxLines[relativePath] ?? MAX_LINES_PER_FILE;
  if (lineCount > allowedLineCount) {
    regressions.push({ file: relativePath, rule: 'max-lines', actual: lineCount, allowed: allowedLineCount });
    return;
  }
  if (lineCount <= MAX_LINES_PER_FILE) {
    return;
  }
  debt.push({ file: relativePath, rule: 'max-lines', actual: lineCount, allowed: allowedLineCount });
  if (lineCount < allowedLineCount) {
    improvements.push(`${relativePath}: max-lines improved ${allowedLineCount} -> ${lineCount}`);
  }
}

function edictTestRoots() {
  const edict = path.join(ROOT, 'edict');
  if (!fs.existsSync(edict)) {
    return [];
  }
  return fs.readdirSync(edict, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(edict, entry.name, 'tests'))
    .filter((root) => fs.lstatSync(root, { throwIfNoEntry: false })?.isDirectory());
}

function collectSpecFiles() {
  const files = [];
  for (const root of [...SPEC_ROOTS, ...edictTestRoots()]) {
    files.push(...collectFilesWithExtension(root, '.mjs'));
  }
  return files.sort();
}

function collectFilesWithExtension(directory, extension) {
  if (!fs.existsSync(directory)) {
    return [];
  }
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFilesWithExtension(fullPath, extension));
      continue;
    }
    if (entry.isFile() && fullPath.endsWith(extension)) {
      files.push(fullPath);
    }
  }
  return files;
}

function collectTypeScriptFiles(directory) {
  if (!fs.existsSync(directory)) {
    return [];
  }

  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTypeScriptFiles(fullPath));
      continue;
    }
    if (entry.isFile() && fullPath.endsWith('.ts')) {
      files.push(fullPath);
    }
  }
  return files.sort();
}

function toRepoPath(filePath) {
  return path.relative(ROOT, filePath).split(path.sep).join('/');
}

function printHuman(result) {
  process.stdout.write('quality gate\n');
  process.stdout.write(`files scanned: ${result.fileCount}\n`);
  process.stdout.write(`rules: ${result.enforcedRules.join(', ')}\n`);

  if (result.regressions.length === 0) {
    process.stdout.write('regressions: none\n');
  } else {
    process.stdout.write('regressions:\n');
    for (const regression of result.regressions) {
      process.stdout.write(`- ${regression.file} ${regression.rule} actual=${regression.actual} allowed=${regression.allowed}\n`);
    }
  }

  if (result.debt.length > 0) {
    process.stdout.write('tracked debt:\n');
    for (const item of result.debt) {
      process.stdout.write(`- ${item.file} ${item.rule} actual=${item.actual} allowed=${item.allowed}\n`);
    }
  }

  if (result.improvements.length > 0) {
    process.stdout.write('improvements:\n');
    for (const improvement of result.improvements) {
      process.stdout.write(`- ${improvement}\n`);
    }
  }
}

main();
