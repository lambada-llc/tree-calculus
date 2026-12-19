// Command line tool for working with DAG modules — DAGs that name their parts
// and can reference each other. See ../../../conventions/ for the conventions
// these operations rely on, and ../../../bin/README.md for usage.

import { readFileSync } from "fs";
import { raise } from "./common.mjs";
import { evaluator as e, formatters } from "./format/formats.mjs";
import { DagModule, is_label, is_symbol_name } from "./module/module.mjs";
import { environment as environment_js } from "./module/env.mjs";
import { link, interface_of } from "./module/link.mjs";
import { transformer as transformer_js } from "./module/transform.mjs";
import { native } from "./runner/native.mjs";
import { to_dag as dagz_to_dag, of_dag as dagz_of_dag } from "./format/dagz.mjs";

// Reduction happens either in Node or in the C++ runner, and the choice is made
// here, once: everything downstream — this file's own `eval`, and every build
// tool that imports the two below — keeps the same signatures either way. See
// ./runner/native.mts for what opts in and why it is not the default.
export const environment = native?.environment ?? environment_js;
export const transformer = native?.transformer ?? transformer_js;
const evaluated = native?.evaluated ?? ((_: string): string => raise('--smallest needs TREE_CALCULUS_RUNNER=eager'));

// Library exports — the pieces a language's own build tool needs in order to
// drive this in process rather than through the command line.
export { DagModule, box, is_label, is_symbol_name, is_private, LEAF } from "./module/module.mjs";
export {
  link, order, interface_of, topological_sort,
  DuplicateDefinitionError, DependencyCycleError,
} from "./module/link.mjs";
export { to_file, of_file, is_plausible_file_name } from "./format/file.mjs";
export { evaluator, formatters, m as marshal } from "./format/formats.mjs";
export { dagz_to_dag, dagz_of_dag };
// The cache's addressing scheme, for a build tool keeping its own store.
export { fingerprint } from "./module/fingerprint.mjs";
export { store as cache_store } from "./module/cache.mjs";

const USAGE = `Usage: dag <command> [options] [file...]

Commands:
  link <file>...          Concatenate modules in dependency order. Rejects a
                          name two modules define, and dependency cycles.
  canonicalize [file]     Hash-cons into globally unique numeric ids.
  qualify --prefix <p> [file]
                          Namespace a module's exports under <p>. Definitions
                          that are not exported stay private, numbered within
                          the module.
  extract --symbol <s>... [file]
                          Keep only what the named symbols are built from, as a
                          DAG naming them. Several share what they share. It
                          comes out canonical, numbered by a walk from the
                          symbols, so from 'link' output it depends only on what
                          they are built from.
  eval [file]             Evaluate a module and print one of its symbols.
  interface [file]        List what a module exports and what it needs.
  dagz [file]             The DAG a dagz file (a compressed DAG) denotes,
                          unreduced, named main.
  compress [file]         The dagz file of the value a DAG ends on, as
                          'extract' writes it, sharing what the DAG shares.
                          Names are dropped.

Options:
  --prefix <p>            Namespace prefix for 'qualify', e.g. 'Bool.'
  --symbol <s>            Which symbol 'extract' keeps — repeat it for several —
                          or which one 'eval' prints. 'eval' defaults to the
                          last one.
  --matching <regex>      'extract's symbols by pattern; '^Nat\\.' is a module.
  --except <regex>        The same, by what they are not.
  --format <f>            Output format for 'eval': ${Object.keys(formatters).join(', ')}.
                          Defaults to term.
  --smallest              'extract' ships each definition as written or as
                          evaluated, whichever leaves the whole smaller. Needs
                          TREE_CALCULUS_RUNNER=eager.
  --as-written            'canonicalize' and 'extract' share a node only with one
                          written the same way, so nodes built through different
                          names stay apart, each attributed to the name it was
                          built through.

A file argument of '-', or no file at all, reads stdin.`;

interface Options {
  prefix?: string;
  symbols: string[];
  matching?: string;
  except?: string;
  format: string;
  as_written: boolean;
  smallest: boolean;
}

const COMMANDS = ['link', 'canonicalize', 'qualify', 'extract', 'eval', 'interface', 'dagz', 'compress'];

function parse_args(argv: string[]): { command: string, files: string[], options: Options } {
  const command = argv[0];
  if (!COMMANDS.includes(command)) raise(`expected one of ${COMMANDS.join(', ')}, got ${command}`);

  const files: string[] = [];
  const options: Options = { symbols: [], format: 'term', as_written: false, smallest: false };
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => i + 1 < argv.length ? argv[++i] : raise(`${arg} needs a value`);
    if (arg === '--prefix') options.prefix = value();
    else if (arg === '--symbol') options.symbols.push(value());
    else if (arg === '--matching') options.matching = value();
    else if (arg === '--except') options.except = value();
    else if (arg === '--format') options.format = value();
    else if (arg === '--as-written') options.as_written = true;
    else if (arg === '--smallest') options.smallest = true;
    else if (arg.startsWith('--')) raise(`unrecognized option ${arg}`);
    else files.push(arg);
  }
  return { command, files, options };
}

const read = (file: string) => readFileSync(file === '-' ? 0 : file, 'utf8');
const read_input = (files: string[]) => read(files.length ? files[0] : '-');

/** What `eval` prints when no symbol is named: whatever the module ends on. */
function last_symbol(text: string): string {
  let last: string | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const words = raw.trim().split(/\s+/).filter(Boolean);
    if (words.length) last = words[0];
  }
  return last ?? raise('module is empty; nothing to evaluate');
}

/** The symbols --symbol, --matching and --except name, of those `module` defines. */
function selected(module: DagModule, options: Options): string[] {
  // Only named definitions; an id is reachable through the lines using it.
  const named = () => [...new Set(module.lines
    .filter(line => line.length > 1 && is_symbol_name(line[0].symbol))
    .map(line => line[0].symbol))];
  const by_pattern = (pattern: string | undefined, wanted: boolean) =>
    pattern === undefined ? [] :
      named().filter(name => new RegExp(pattern).test(name) === wanted);
  const symbols = [...new Set([
    ...options.symbols,
    ...by_pattern(options.matching, true),
    ...by_pattern(options.except, false),
  ])];
  return symbols.length ? symbols : raise('needs --symbol, --matching or --except');
}

function run(command: string, files: string[], options: Options): Uint8Array {
  const utf8 = (s: string) => new TextEncoder().encode(s);

  switch (command) {
    case 'link':
      if (!files.length) raise('link needs at least one file');
      return utf8(link(files.map(name => ({ name, text: read(name) }))));

    case 'canonicalize':
      return utf8(DagModule.parse(read_input(files)).canonicalize({ as_written: options.as_written }).toString());

    case 'qualify': {
      const prefix = options.prefix ?? raise('qualify needs --prefix');
      return utf8(DagModule
        .parse(read_input(files), { absorb_internal_aliases: false })
        .qualify(prefix)
        .toString());
    }

    case 'extract': {
      const module = DagModule.parse(read_input(files));
      const smallest = options.smallest ? evaluated : undefined;
      return utf8(module.extract(selected(module, options), { as_written: options.as_written, smallest }).toString());
    }

    case 'eval': {
      const text = read_input(files);
      const origin = files.length && files[0] !== '-' ? files[0] : '';
      const format = formatters[options.format] ?? raise(`unrecognized format ${options.format}`);
      const value = environment(e, text, { origin })(options.symbols.at(-1) ?? last_symbol(text));
      const out = format.to(value);
      return options.format === 'buffer' ? out : new Uint8Array([...out, 10]);
    }

    case 'interface': {
      const { exports, imports } = interface_of(read_input(files));
      return utf8([
        ...exports.map(s => `export ${s}`),
        ...imports.map(s => `import ${s}`),
      ].join('\n') + '\n');
    }

    case 'dagz': {
      const file = files.length ? files[0] : '-';
      return utf8(dagz_to_dag(new Uint8Array(readFileSync(file === '-' ? 0 : file))));
    }

    case 'compress':
      return dagz_of_dag(read_input(files));

    default:
      return raise(`unrecognized command ${command}`);
  }
}

if (typeof require !== 'undefined' && require.main === module) {
  const argv = process.argv.slice(2);
  if (!argv.length || argv[0] === '-h' || argv[0] === '--help') {
    console.log(USAGE);
  } else {
    // Usage belongs with a misuse of the command line, not with a module that
    // turned out not to link.
    let parsed;
    try {
      parsed = parse_args(argv);
    } catch (error: any) {
      console.error(`dag: ${error?.message ?? error}\n\n${USAGE}`);
      process.exit(1);
    }
    try {
      process.stdout.write(run(parsed.command, parsed.files, parsed.options));
    } catch (error: any) {
      console.error(`dag ${parsed.command}: ${error?.message ?? error}`);
      process.exit(1);
    }
  }
}
