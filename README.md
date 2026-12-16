# Decision Helper

### ▶ Open it: **[g2010a.github.io/decision-helper](https://g2010a.github.io/decision-helper/)**

Make a hard choice with a decision tree. Pick a model (or bring your own), put in your own costs and chances, and see:

- **the recommended option** and how far ahead it is of the next best one,
- **what could change the decision**: the smallest single change that would make another option win,
- **how the values roll up**: every step with its chance, value and the math behind it.

Everything runs in your browser. Nothing you type is sent anywhere.

## Try a built-in model

- [Repair the car or replace it?](https://g2010a.github.io/decision-helper/?tree=car_repair)
- [Should I get vaccinated against COVID?](https://g2010a.github.io/decision-helper/?tree=covid_vaccination)

## Make your own model with AI

1. Copy the prompt below (it is also behind the **Copy AI prompt** button in the app).
2. Paste it into the AI assistant you use (Claude, ChatGPT or any other) and answer its questions about your decision.
3. Copy the YAML it gives you. In the app, click the model name at the top, then **Paste or upload YAML**, paste it and click **Open model**.
4. Change any number to match your situation. Use **Share** to copy a link to your model, with or without your numbers.

<details>
<summary><strong>The prompt</strong> (click to expand)</summary>

````text
You are helping me build a decision model for the "Decision Helper" app. The goal is one YAML file in the format below.

STEP 1: INTERVIEW ME FIRST
Before writing any YAML, ask me short questions (at most 8, in one message) to learn:
- the decision, and the options I am choosing between
- whether lower is better (costs, time) or higher is better (rewards), and the unit
- for each option: what could happen, how likely each thing is, and what it would cost or return
- costs or rewards that apply to more than one option (for example, a rental car)
If I don't know a number, propose a reasonable default and say what it is based on. Defaults are only starting points; I will adjust every number in the app.

STEP 2: WRITE THE YAML
- Top level: tree (snake_case id), title (the question), objective (min or max), unit, inputs, root.
- inputs: values used in more than one place, or that I named. Each has var, label, default, and optionally unit, group (the label of the option it belongs to) and level (key or detail). Mark as key the 3 to 6 inputs that most affect the result; everything else is detail.
- root: a node with type: decision whose children are the options.
- Every node has a label (plain words) and a var (snake_case, unique in the file).
- Decision node (type: decision): picks the best child by the objective. Its children have no prob.
- Chance node (type: chance): its value is "expected", the sum of prob × child value. To add a cost or reward on top, write value: expected + some_var.
- Outcome node (no children): value is a number, an input var, or a formula.
- prob: a number from 0 to 1, an input var, a formula, or remainder (1 minus its siblings). Use remainder for at most one child per chance node. A chance node's children must add up to 1.
- weight: instead of prob, all children of a chance node may use weight, any numbers 0 or more; the app divides each by their total. Use this when relative likelihoods are easier to state than percentages.
- A number written directly on a node becomes an editable default. Add key: true to a node whose numbers belong among the key inputs.
- Formulas may use + - * /, parentheses, comparisons, and/or/not, min, max, avg, round, abs, if(condition, a, b), input vars, node vars (the node's value) and node.prob. Quote any formula that contains a comma inside { } braces.
- To count a reward when objective is min, subtract it, for example: value: new_car_price - sale_price. With objective max, write harms as negative numbers.
- Keep it to 5 levels deep and 30 editable values unless I ask for more.

STEP 3: CHECK BEFORE ANSWERING
- every var used in a formula is defined, with no circular references
- each chance node's probabilities add up to 1 at the defaults
- calculate each option's value at the defaults

ANSWER FORMAT
The YAML in one code block, then a short list: each option's value at the defaults, the recommended option, and its margin over the next best. Nothing else.

EXAMPLE
```yaml
tree: car_repair
title: Repair the car or replace it?
objective: min
unit: USD
inputs:
  - { var: incoming_repairs, label: Incoming repair costs, default: 12250, group: Proceed with diagnostic, level: key }
root:
  label: What should I do with the car?
  type: decision
  children:
    - label: Proceed with diagnostic
      var: diagnostic
      type: chance
      value: expected + incoming_repairs
      children:
        - label: Harder fix
          var: harder_fix
          type: chance
          prob: 0.7
          key: true
          children:
            - { label: New camshaft, var: camshaft, prob: 0.5, value: 5050 }
            - { label: New engine, var: engine, prob: 0.1, value: 12400 }
            - { label: Something in between, var: between, prob: remainder, value: "avg(camshaft, engine)" }
        - { label: Simple fix, var: simple_fix, prob: remainder, value: 1700 }
    - { label: Retrofit electric, var: retrofit, value: 44150 }
    - { label: Buy new car, var: new_car, value: 19150 }
```
Values at defaults: Proceed with diagnostic 17,838.50; Buy new car 19,150; Retrofit electric 44,150. Recommended: Proceed with diagnostic, 1,311.50 below Buy new car.
````

</details>

You can also write or edit a model by hand with **Edit YAML** in the app. The format is described in [docs/schema.md](docs/schema.md).

## Privacy

Models and your numbers stay in your browser. In a share link, your numbers and any model you pasted come after the `#`, a part of the address that browsers never send to the web server, so only the people you give the link to can see them.

---

Developers: see [docs/development.md](docs/development.md).
