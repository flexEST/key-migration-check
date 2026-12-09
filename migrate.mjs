#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const types = new Set(['boolean', 'integer', 'string']);
const conversions = new Map([
  ['boolean:string', v => String(v)],
  ['integer:string', v => String(v)],
  ['string:boolean', v => v === 'true' ? true : v === 'false' ? false : undefined],
  ['string:integer', v => /^(?:0|-?[1-9][0-9]*)$/.test(v) && Number.isSafeInteger(Number(v)) ? Number(v) : undefined],
]);
const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const fits = (v, t) => t === 'integer' ? Number.isSafeInteger(v) : typeof v === t;
const sorted = obj => Object.keys(obj).sort();
const check = (pass, why) => { if (!pass) throw new Error(why); };

export function preview(input) {
  check(record(input), 'expected a manifest object');
  const { source, target, settings, rules = {} } = input;
  for (const [name, obj] of Object.entries({source, target, settings, rules}))
    check(record(obj), name + ' must be an object');
  for (const key of sorted(source)) check(types.has(source[key]), 'invalid source type for ' + key);
  for (const key of sorted(target)) {
    const field = target[key];
    check(record(field) && types.has(field.type), 'invalid target type for ' + key);
    check(!Object.hasOwn(field, 'required') || typeof field.required === 'boolean',
      'required must be a boolean for ' + key);
    if (Object.hasOwn(field, 'default')) check(fits(field.default, field.type), 'invalid default for ' + key);
  }
  for (const key of sorted(rules)) {
    const rule = rules[key];
    check(Object.hasOwn(source, key), 'rule for undeclared source key ' + key);
    check(record(rule), 'invalid rule for ' + key);
    check(sorted(rule).every(k => ['to', 'drop', 'convert'].includes(k)), 'unknown rule field for ' + key);
    if (Object.hasOwn(rule, 'drop')) {
      check(rule.drop === true && sorted(rule).length === 1, 'drop rule must be {drop:true} for ' + key);
    } else {
      check(Object.hasOwn(rule, 'to') && typeof rule.to === 'string' && Object.hasOwn(target, rule.to),
        'unknown destination for rule ' + key);
      if (Object.hasOwn(rule, 'convert')) {
        check(rule.convert === true && conversions.has(source[key] + ':' + target[rule.to].type),
          'unsupported conversion for rule ' + key);
      }
    }
  }

  const issues = [], operations = [], mapped = new Map();
  const problem = (code, key, extras = {}) => issues.push({code, key, ...extras});
  for (const key of sorted(settings)) {
    if (!Object.hasOwn(source, key)) {
      problem('undeclared_source', key);
      continue;
    }
    const rule = Object.hasOwn(rules, key) ? rules[key] : null;
    if (rule?.drop) {
      operations.push({kind:'drop', from:key});
      continue;
    }
    const to = rule?.to ?? key;
    if (!Object.hasOwn(target, to)) {
      problem('unmapped_source', key);
      continue;
    }
    if (!mapped.has(to)) mapped.set(to, []);
    mapped.get(to).push({key, rule, value: settings[key]});
  }

  const proposed = Object.create(null);
  for (const key of sorted(target)) {
    const field = target[key];
    const inputs = mapped.get(key) ?? [];
    if (inputs.length > 1) {
      problem('collision', key, {sources:inputs.map(v => v.key)});
      continue;
    }
    if (!inputs.length) {
      if (Object.hasOwn(field, 'default')) {
        proposed[key] = field.default;
        operations.push({kind:'default', to:key});
      } else if (field.required) problem('missing_required', key);
      continue;
    }
    const {key:from, rule, value:original} = inputs[0];
    const t = source[from];
    if (!fits(original, t)) {
      problem('source_type_mismatch', from, {expected:t});
      continue;
    }
    if (t !== field.type && !rule?.convert) {
      problem('conversion_required', from, {target:key, fromType:t, toType:field.type});
      continue;
    }
    const result = rule?.convert ? conversions.get(t + ':' + field.type)(original) : original;
    if (result === undefined) {
      problem('lossy_conversion', from, {target:key, fromType:t, toType:field.type});
      continue;
    }
    proposed[key] = result;
    operations.push({kind: rule?.convert ? 'convert' : from === key ? 'retain' : 'rename', from, to:key});
  }
  return {safe:issues.length === 0, proposed:issues.length === 0 ? proposed : null, operations, issues};
}
// JSON.parse validates syntax first. Scan its valid token stream for duplicate
// object fields, which JSON.parse would silently collapse (including escaped keys).
function strictParse(raw) {
  const parsed = JSON.parse(raw);
  const tokens = raw.match(/"(?:[^"\\]|\\.)*"|[{}\[\],:]|[^\s{}\[\],:"]+/g) ?? [];
  let i = 0;
  const scan = () => {
    const token = tokens[i++];
    if (token === '{') {
      const seen = new Set();
      while (tokens[i] !== '}') {
        const field = JSON.parse(tokens[i++]);
        check(!seen.has(field), 'duplicate object key ' + JSON.stringify(field));
        seen.add(field);
        i++; // :
        scan();
        if (tokens[i] === ',') i++;
      }
      i++;
    } else if (token === '[') {
      while (tokens[i] !== ']') {
        scan();
        if (tokens[i] === ',') i++;
      }
      i++;
    } else if (/^[-0-9]/.test(token)) {
      check(/^(?:0|-?[1-9][0-9]*)$/.test(token) && Number.isSafeInteger(Number(token)),
        'numbers must be canonical safe integers');
    }
  };
  scan();
  return parsed;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    check(process.argv.length === 3, 'usage: node migrate.mjs manifest.json');
    const result = preview(strictParse(readFileSync(process.argv[2], 'utf8')));
    console.log(JSON.stringify(result, null, 2));
    if (!result.safe) process.exitCode = 1;
  } catch (err) {
    console.error('key-migration-check: ' + err.message);
    process.exitCode = 2;
  }
}
