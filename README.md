# Key Migration Check

Preview an app settings migration against an actual saved settings snapshot before you ship it. Give the tool your old and new schemas plus the intended mapping. It emits a reviewable operation list and either a complete candidate snapshot or the issues that block it. It never changes the input or applies the migration.

Requires Node.js 20 or later. No dependencies or network calls.

```sh
node migrate.mjs demo.json
node --test test.mjs
```

The demo converts the old `nightMode` string into `darkMode: true`, adds the new `animations` default, carries two settings forward, and lists an intentional drop of `tipsSeen`. If two old keys land on the same target (even with equal values), the tool reports both sources and withholds the proposed snapshot.

## Manifest

| Field | Purpose |
| --- | --- |
| `source` | Maps each old key to `boolean`, `integer`, or `string` |
| `target` | Maps each new key to an object with `type` and optional `required` or `default` |
| `settings` | One old settings snapshot to check |
| `rules` | Map an old key via `{"to":"newKey"}`, opt in to a type conversion via `{"to":"newKey","convert":true}`, or explicitly discard via `{"drop":true}` |

If no rule is supplied, a key maps to the same name. It is an error for a present key to lack a declared destination or explicit drop. Defaults fill absent targets, not failed conversions. `required` defaults to false. The tool checks present values against the declared source type before converting them; an explicit drop skips that validation.

Supported conversions are boolean/integer to string and canonical string to boolean or safe integer. Boolean strings must be literally `"true"` or `"false"`. Integer strings reject leading zeros, `-0`, whitespace, and out-of-range magnitudes. JSON numbers likewise must be canonical safe integers; duplicate object fields are invalid. Nested setting values, floats, arbitrary expressions, and automatic type coercion are outside scope.

| Exit | Meaning |
| --- | --- |
| 0 | Safe candidate emitted to stdout, including any explicitly allowed drops |
| 1 | Snapshot blocked; JSON report to stdout with `proposed: null` |
| 2 | Invalid manifest, unreadable input, or wrong arguments; diagnostic to stderr |

Run against representative snapshots in CI before release. Passing one snapshot does not establish compatibility with all historical values, and emitted settings are not redacted. Use synthetic or approved non-sensitive CI fixtures.

MIT.
