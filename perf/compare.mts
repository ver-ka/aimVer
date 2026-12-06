// npm run probe:compare -- <base> <new>: two probe results compared without a run, by the pass's rule
// (summary.ts, worse). Each argument is a label in perf/results/ or a path to a .json file.
import fs from 'node:fs';
import path from 'node:path';
import type * as Summary from './summary';

// Node runs this file by stripping its types; a literal './summary.ts' would need allowImportingTsExtensions.
const SUMMARY = './summary.ts';
const { compareTable, LEGEND, worse, worseLines } = (await import(SUMMARY)) as typeof Summary;

function read(arg: string): Summary.Results {
  if (!arg.endsWith('.json') && !/^[\w.-]+$/.test(arg)) throw new Error(`${arg} is neither a label nor a .json file`);
  const file = arg.endsWith('.json') ? path.resolve(arg) : path.join(import.meta.dirname, 'results', `${arg}.json`);
  if (!fs.existsSync(file)) throw new Error(`no ${path.relative(process.cwd(), file)}`);
  return JSON.parse(fs.readFileSync(file, 'utf8')) as Summary.Results;
}

const args = process.argv.slice(2);
if (args.length !== 2) {
  console.error('usage: npm run probe:compare -- <base> <new>   (labels in perf/results/, or .json files)');
  process.exit(2);
}
const [base, after] = args.map(read);
const named = (r: Summary.Results) => `${r.label} (${r.commit}${r.dirty ? ', dirty' : ''}, ${r.repeat} runs)`;
const [b, a] = [base.runs.flat(), after.runs.flat()];
console.log([`framerate probe ${named(after)} against ${named(base)}`, '', compareTable(b, a), '', worseLines(worse(b, a)), '', LEGEND].join('\n'));
