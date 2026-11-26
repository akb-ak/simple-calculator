# simple-calculator

A small command-line calculator in Python. Parses an arithmetic expression and
prints the result.

```
$ python calculator.py "2 + 3 * 4"
14

$ python calculator.py "(7 - 2) / 4"
1.25
```

Run it with no arguments for an interactive prompt:

```
$ python calculator.py
> 12 / 5
2.4
> quit
```

## Supported

`+` `-` `*` `/` `//` `%` `**`, parentheses, unary minus, and decimals.
Integer results print as integers; everything else as a float.

## Why not `eval()`

`eval()` on a string from a user runs whatever that string says, which is not a
thing a calculator should do. This walks Python's own parsed syntax tree and
evaluates only the node types above, so anything else is rejected with an
error rather than executed.

## Requirements

Python 3.10+. No dependencies.

## Tests

```
python -m unittest test_calculator -v
```
