# Model format

A model is one YAML file. The app reads it, checks it, and lists every number people can change.

## Top level

| Field | Required | Meaning |
|---|---|---|
| `tree` | recommended | Short id in snake_case, used in links and file names. |
| `title` | recommended | The question, shown at the top. |
| `objective` | no | `min` (default): the lowest value wins, for costs. `max`: the highest value wins, for values or rewards; write harms as negative numbers. |
| `unit` | no | `USD`, `EUR`, `GBP`, … are shown as currency; any other text is shown after the number. |
| `inputs` | no | Shared values (see below). |
| `root` | yes | The top node, normally a decision whose children are the options. |

## Nodes

| Field | Meaning |
|---|---|
| `label` | Text shown to people. |
| `var` | Name used in formulas (letters, digits, `_`). Made from the label if missing, but set it if formulas refer to the node. |
| `type` | `decision` or `chance`. Nodes without children are outcomes. If omitted, a node whose children have `prob` or `weight` is a chance node; otherwise a decision. |
| `value` | Outcome: a number, an input name or a formula. Chance node: optional; a formula that may use `expected` (the sum of chance × child value), e.g. `expected + incoming_repairs`. Decision nodes ignore it. |
| `prob` | For children of a chance node: the chance of this node given its parent. A number from 0 to 1, an input name, a formula, or `remainder` (1 minus its siblings; at most one per chance node). Siblings should add up to 1; the app warns if not. |
| `weight` | Instead of `prob`, for all children of a chance node: numbers 0 or more, divided by their total. Weights 100, 0, 23 become 81.3%, 0%, 18.7%. |
| `key` | `true` lists this node's numbers among the key inputs. |
| `children` | Nested nodes. |

A decision node's value is its best child under the objective.

## Inputs

```yaml
inputs:
  - { var: replacement_car, label: Replacement car cost, default: 25000, group: Buy new car, level: key }
```

| Field | Meaning |
|---|---|
| `var` | Name used in formulas. |
| `label` | Text shown to people. |
| `default` | Starting value; people can change it. |
| `type` | `probability` for a chance from 0 to 1 (shown and typed as a percentage). |
| `unit` | Overrides the model's unit for this input. |
| `group` | The label of the option it belongs to, so it is shown with that option; any other text makes a group of its own. |
| `level` | `key` (default) is shown first; `detail` goes under "More inputs". |
| `min`, `max` | Limits used when searching for what could change the decision. |

Numbers written directly on nodes (`value: 5050`, `prob: 0.5`, `weight: 23`) are editable too, named after the node: `camshaft`, `camshaft.prob`, `camshaft.weight`.

## Formulas

- Numbers, input names, node names (the node's value) and `node.prob` / `node.weight`
- `+ - * /` and parentheses
- Comparisons `< <= > >= == !=`, and `and`, `or`, `not` (true is 1, false is 0)
- Functions: `min(...)`, `max(...)`, `avg(...)`, `round(x)` or `round(x, digits)`, `abs(x)`, `if(condition, a, b)`

Formulas are interpreted by the app; they cannot run code. Inside `{ }` flow mappings, quote formulas that contain a comma: `value: "avg(camshaft, engine)"`.

## Checks

The app reports, before running: unknown names, duplicate or reserved names, outcomes without a value, children of a chance node without a `prob` or `weight`, mixed `prob` and `weight`, more than one `remainder`, and probabilities outside 0 to 1. While running it reports chances that don't add up to 100%, negative chances, circular references and division by zero.

## What could change the decision

For each editable number, with the others fixed, the app finds the value at which a different option becomes best, within its allowed range (chances 0 to 100%; costs and values keep their sign unless `min`/`max` say otherwise). The three closest, relative to the current value, are shown as "If: … Then: …".
